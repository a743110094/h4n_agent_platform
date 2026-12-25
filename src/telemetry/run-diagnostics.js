import { sessionMetrics } from './session-metrics.js'
import { Errors } from '../errors.js'
import { redactText } from '../audit/sanitize.js'

const knownTools = new Set(['bash', 'read', 'write', 'edit', 'workstation_browser', 'web_search'])
/**
 * 允许落库的错误码。不在这个集合里的码一律收成 INTERNAL ——
 * 一张"错误码是上游随手拼的字符串"的表没法用来筛。
 *
 * `NEEDS_REAUTH` 是定时任务专用：到点触发时拿不到用户登录态，任务根本没跑起来
 * （见 src/cron/scheduler.js）。它与 UNAUTHENTICATED 的区别是**主语不同** ——
 * 这个说的是"那条任务缺凭据"，不是"这次请求的人没登录"。
 */
const codes = new Set(['MODEL_ERROR', 'ABORTED', 'NEEDS_REAUTH', 'UNAUTHENTICATED', 'FORBIDDEN', 'BAD_REQUEST', 'NOT_FOUND', 'CONFLICT', 'BUSY', 'RATE_LIMITED', 'UPSTREAM', 'TIMEOUT', 'INTERNAL'])
const safeCode = code => codes.has(code) ? code : 'INTERNAL'

function sanitize(type, data) {
  switch (type) {
    // usage 的三个 token 字段是互斥切片（prompt = input + cacheRead + cacheWrite）。
    // cacheWrite 不能丢：丢了就凑不出这次请求到底发了多少，也会把缓存写入误读成"没发生"。
    case 'usage': return Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite'].map(k => [k, Number.isSafeInteger(data[k]) && data[k] >= 0 ? data[k] : null]))
    case 'tool_call': case 'tool_result': return { toolName: knownTools.has(data.toolName) ? data.toolName : 'other', ...(type === 'tool_result' ? { isError: data.isError === true } : {}) }
    case 'text_end': return ['error', 'aborted', 'length'].includes(data.stopReason) ? { stopReason: data.stopReason } : null
    case 'compaction': return ['start', 'end'].includes(data.state) ? { state: data.state } : null
    case 'error': return { code: safeCode(data.code) }
    case 'lease_conflict': case 'sse_gap': return {}
    default: return null
  }
}

export function createRunDiagnostics(client, logger, modelStore, currency) {
  // Serialize writes per run, without making the live stream wait for storage.
  const pending = new Map()
  function enqueue(id, fn) {
    const task = (pending.get(id) || Promise.resolve()).then(fn).catch(() => logger.warn('Run diagnostics write failed', { runId: id }))
    pending.set(id, task)
    task.then(() => { if (pending.get(id) === task) pending.delete(id) })
    return task
  }
  return {
    start(data) { return enqueue(data.runId, () => client.cloudTaskRun.create({ data: { ...data, status: 'running' } })) },
    /**
     * 收掉一次运行。
     *
     * `message` 是**失败的人能读懂的那句话**（AppError.message），进主表的
     * `error_message`。从前只有 errorCode，而 "UPSTREAM" 这三个字母回答不了
     * 用户或管理员真正在问的问题："到底为什么失败"。
     *
     * 脱敏 + 截断在写之前做一次（redactText）：上游的错误体经常顺手回显
     * 请求头或密钥，而这张表会被管理台的审计页原样读出来。
     * 成功时不写 —— 留一个空串，让"没失败"和"失败但没留原因"分得开。
     */
    finish(runId, code, message = '') {
      const reason = code && message ? redactText(message) : null
      const data = {
        endedAt: new Date(),
        status: code ? 'error' : 'ok',
        errorCode: code ? safeCode(code) : null,
        errorMessage: reason,
      }
      return enqueue(runId, () => client.cloudTaskRun.update({ where: { runId }, data }))
    },
    event(runId, eventType, data = {}) {
      const details = sanitize(eventType, data)
      if (!details) return
      const source = ['error', 'lease_conflict', 'sse_gap'].includes(eventType) ? 'platform' : 'sdk'
      const occurredAt = new Date()
      return enqueue(runId, () => client.runEvent.create({ data: { runId, occurredAt, source, eventType, details } }))
    },
    async hotMarketIds(visibleIds) {
      // Only attributed runs of currently visible entries qualify. In particular,
      // market_a_* is distinct from the author's private draft a_*.
      const groups = await client.cloudTaskRun.groupBy({
        by: ['chatAgentId'], where: { chatAgentId: { in: visibleIds } },
        _count: { _all: true },
      })
      return new Set(groups.filter(row => row._count._all > 0).sort((a, b) =>
        b._count._all - a._count._all || (a.chatAgentId < b.chatAgentId ? -1 : 1)
      ).slice(0, 5).map(row => row.chatAgentId))
    },
    async agentUsageCounts(username) {
      // Prisma omits undefined predicates; never turn a missing owner into a global count.
      if (typeof username !== 'string' || !username) throw Errors.badRequest('Missing run owner')
      // runId is the primary key: events, retries within a run and SSE replay add no rows.
      const groups = await client.cloudTaskRun.groupBy({
        by: ['chatAgentId'], where: { username, OR: [{ chatAgentId: { not: null } }, { source: { not: 'cron' } }] },
        _count: { _all: true },
      })
      // An old chat cannot safely be attributed using today's session binding.
      const counts = new Map()
      let usageHistoryPartial = false
      for (const { chatAgentId, _count } of groups) {
        if (chatAgentId === null) usageHistoryPartial = true
        else counts.set(chatAgentId, _count._all)
      }
      return { counts, usageHistoryPartial }
    },
    async cleanup() { return client.runEvent.deleteMany({ where: { occurredAt: { lt: new Date(Date.now() - 30 * 86400000) } } }) },
    async session(username, sessionKey, params) {
      const limit = Number(params.get('limit') ?? 50)
      if (!sessionKey || !Number.isInteger(limit) || limit < 1 || limit > 100) throw Errors.badRequest('Invalid session pagination')
      let after
      if (params.has('cursor')) {
        try {
          const [stamp, id] = JSON.parse(params.get('cursor'))
          const time = new Date(stamp)
          if (time.toISOString() !== stamp || typeof id !== 'string' || !id || id.length > 64) throw Error()
          after = { OR: [{ startedAt: { gt: time } }, { startedAt: time, runId: { gt: id } }] }
        } catch { throw Errors.badRequest('Invalid session cursor') }
      }
      const [summary, rows, entries, latestRun] = await client.$transaction([
        client.$queryRaw`SELECT count(*)::text AS runs, count(u.run_id)::text AS covered, coalesce(sum(u.input_tokens),0)::text AS input, coalesce(sum(u.output_tokens),0)::text AS output, coalesce(sum(u.cache_read_tokens),0)::text AS "cacheRead" FROM ap_cloud_task_run r LEFT JOIN ap_usage u ON u.run_id=r.run_id AND u.username=r.username WHERE r.username=${username} AND r.session_key=${sessionKey}`,
        client.cloudTaskRun.findMany({ where: { username, sessionKey, ...after }, orderBy: [{ startedAt: 'asc' }, { runId: 'asc' }], take: limit + 1, select: { runId: true, startedAt: true, status: true, modelId: true } }),
        client.cloudSessionEntry.findMany({ where: { username, sessionKey }, orderBy: { seq: 'asc' }, select: { payload: true } }),
        client.cloudTaskRun.findFirst({ where: { username, sessionKey }, orderBy: [{ startedAt: 'desc' }, { runId: 'desc' }], select: { runId: true, startedAt: true, status: true, modelId: true } }),
      ], { isolationLevel: 'RepeatableRead' })
      const runs = rows.slice(0, limit), last = runs.at(-1)
      const eventCounts = {}
      if (runs.length) {
        const grouped = await client.runEvent.groupBy({
          by: ['runId', 'eventType'],
          where: { runId: { in: runs.map(row => row.runId) } },
          _count: { _all: true },
        })
        for (const row of grouped) (eventCounts[row.runId] ??= {})[row.eventType] = row._count._all
      }
      return { ok: true, summary: summary[0], metrics: sessionMetrics(entries, await modelStore?.metricModels(), typeof currency === 'function' ? currency() : currency), runs, latestRun, eventCounts, nextCursor: rows.length > limit ? JSON.stringify([last.startedAt, last.runId]) : null }
    },
    async page(runId, username, params) {
      const cursor = params.get('afterSeq') ?? params.get('cursor'), limit = Number(params.get('limit') ?? 50)
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor !== null && (!/^\d{1,19}$/.test(cursor) || BigInt(cursor) > 9223372036854775807n))) throw Errors.badRequest('Invalid diagnostics pagination')
      const run = await client.cloudTaskRun.findFirst({ where: username === null ? { runId } : { runId, username }, select: { runId: true, status: true, traceId: true, startedAt: true, endedAt: true, errorCode: true } })
      if (!run) throw Errors.notFound('Run not found')
      const [usage, rows] = await Promise.all([
        client.usage.findUnique({ where: { runId }, select: { inputTokens: true, outputTokens: true, cacheReadTokens: true } }),
        client.runEvent.findMany({ where: { runId, ...(cursor ? { seq: { gt: BigInt(cursor) } } : {}) }, orderBy: { seq: 'asc' }, take: limit + 1, select: { seq: true, occurredAt: true, source: true, eventType: true, details: true } }),
      ])
      if (!run.traceId) delete run.traceId
      if (!run.errorCode) delete run.errorCode
      const events = rows.slice(0, limit).map(row => ({ ...row, seq: String(row.seq) }))
      return { ok: true, run, usage: usage && { input: Number(usage.inputTokens), output: Number(usage.outputTokens), cacheRead: Number(usage.cacheReadTokens) }, events, nextCursor: rows.length > limit ? events.at(-1).seq : null }
    },
  }
}
