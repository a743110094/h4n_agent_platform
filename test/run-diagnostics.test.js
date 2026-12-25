import test from 'node:test'
import assert from 'node:assert/strict'
import { createRunDiagnostics } from '../src/telemetry/run-diagnostics.js'
import { createAccountRoutes } from '../src/http/routes/accounts.js'

function fixture() {
  let run, usage = null, warnings = 0, expiry
  const rows = []
  const client = {
    cloudTaskRun: {
      create({ data }) { run = data }, update({ data }) { Object.assign(run, data) },
      findFirst({ where, select }) { return where.runId === run.runId && (!where.username || where.username === run.username) ? Object.fromEntries(Object.keys(select).map(k => [k, run[k]])) : null },
    },
    runEvent: {
      create({ data }) { rows.push({ ...data, seq: BigInt(rows.length + 1) }) },
      findMany({ where, take }) { return rows.filter(r => r.seq > (where.seq?.gt ?? 0n)).slice(0, take) },
      deleteMany({ where }) { expiry = where.occurredAt.lt },
    }, usage: { findUnique: () => usage },
  }
  const d = createRunDiagnostics(client, { warn() { warnings++ } })
  d.start({ runId: 'r', username: 'alice', traceId: 't' })
  return { d, client, rows, ledger: value => { usage = value }, warnings: () => warnings, expiry: () => expiry }
}

test('ordered owner timeline, exact cursor, usage reconciliation and safe details', async () => {
  const { d, ledger } = fixture()
  for (const input of [3, 4]) d.event('r', 'usage', { input, output: 0, cacheRead: 1, cacheWrite: 2, prompt: 'secret' })
  d.event('r', 'tool_call', { toolName: 'bash', args: 'secret' })
  d.event('r', 'sse_gap', { token: 'secret' })
  await d.finish('r')
  const page = params => d.page('r', 'alice', new URLSearchParams(params))
  assert.equal((await page()).usage, null)
  ledger({ inputTokens: 0n, outputTokens: 0n, cacheReadTokens: 0n })
  assert.equal((await page()).usage.input, 0)
  ledger({ inputTokens: 7n, outputTokens: 0n, cacheReadTokens: 2n })
  const first = await page('limit=2'), last = await page(`afterSeq=${first.nextCursor}`)
  assert.equal(first.usage.input, first.events.reduce((sum, e) => sum + e.details.input, 0))
  // 三个 token 字段互斥，cacheWrite 必须留下来：丢掉它，这次请求的真实 prompt 量就凑不出来
  assert.equal(first.events[0].details.cacheWrite, 2)
  assert.equal(first.run.traceId, 't')
  assert.deepEqual(last.events.map(e => e.eventType), ['tool_call', 'sse_gap'])
  assert.equal(last.events[1].source, 'platform')
  assert.equal(last.nextCursor, null)
  assert.ok(!JSON.stringify([first, last]).includes('secret'))
  await assert.rejects(d.page('r', 'bob', new URLSearchParams()), { code: 'NOT_FOUND' })
  await assert.rejects(page('afterSeq=9223372036854775808'), { code: 'BAD_REQUEST' })
})

test('collection failure does not poison later writes; cleanup targets old events', async () => {
  const { d, client, warnings, expiry } = fixture()
  client.runEvent.create = () => { throw Error('offline') }
  await d.event('r', 'error', { code: 'unknown-secret' })
  await d.finish('r', 'unknown-secret')
  assert.equal(warnings(), 1)
  assert.equal((await d.page('r', null, new URLSearchParams())).run.errorCode, 'INTERNAL')
  await d.cleanup()
  assert.ok(Math.abs(Date.now() - expiry() - 30 * 86400000) < 1000)
})

test('admin lookup requires admin role before reading another owner’s timeline', async () => {
  const { d } = fixture()
  await d.finish('r')
  const route = createAccountRoutes({ diagnostics: d, users: { get: name => ({ role: name === 'root' ? 'admin' : 'user' }) } })
  const call = username => route({ req: { method: 'GET' }, url: new URL('http://localhost/v1/admin/runs/r/diagnostics'), subject: { username }, sendJson: (_, status, data) => ({ status, data }) })
  await assert.rejects(call('bob'), { code: 'FORBIDDEN' })
  assert.equal((await call('root')).data.run.runId, 'r')
})

test('session page counts events per run, limited to the page and its owner', async () => {
  const events = [
    { runId: 'r1', eventType: 'tool_call' }, { runId: 'r1', eventType: 'tool_call' }, { runId: 'r1', eventType: 'usage' },
    { runId: 'r2', eventType: 'error' }, { runId: 'other', eventType: 'tool_call' },
  ]
  const runs = [
    { runId: 'r1', username: 'alice', sessionKey: 's', startedAt: new Date(1), status: 'ok' },
    { runId: 'r2', username: 'alice', sessionKey: 's', startedAt: new Date(2), status: 'failed' },
    { runId: 'r3', username: 'alice', sessionKey: 's', startedAt: new Date(3), status: 'ok' },
    { runId: 'other', username: 'bob', sessionKey: 's', startedAt: new Date(4), status: 'ok' },
  ]
  let groupWhere = null
  const client = {
    $queryRaw: async () => [{ runs: '3', covered: '2', input: '3', output: '5', cacheRead: '7' }],
    $transaction: async ops => Promise.all(ops),
    cloudTaskRun: {
      findMany: async ({ where }) => runs.filter(r => r.username === where.username && r.sessionKey === where.sessionKey).map(r => ({ runId: r.runId, startedAt: r.startedAt, status: r.status, modelId: null })),
      findFirst: async ({ where }) => {
        const latest = runs.filter(r => r.username === where.username && r.sessionKey === where.sessionKey)
          .sort((a, b) => b.startedAt - a.startedAt || b.runId.localeCompare(a.runId))[0]
        return latest ? { runId: latest.runId, startedAt: latest.startedAt, status: latest.status, modelId: null } : null
      },
    },
    cloudSessionEntry: { findMany: async () => [] },
    runEvent: { groupBy: async ({ where }) => {
      groupWhere = where
      const counts = {}
      for (const e of events) if (where.runId.in.includes(e.runId)) (counts[e.runId] ??= {})[e.eventType] = (counts[e.runId][e.eventType] ?? 0) + 1
      return Object.entries(counts).flatMap(([runId, byType]) => Object.entries(byType).map(([eventType, n]) => ({ runId, eventType, _count: { _all: n } })))
    } },
  }
  const page = await createRunDiagnostics(client, console).session('alice', 's', new URLSearchParams({ limit: '2' }))
  assert.deepEqual(page.runs.map(r => r.runId), ['r1', 'r2'])
  assert.equal(page.latestRun.runId, 'r3')
  assert.deepEqual(page.eventCounts, { r1: { tool_call: 2, usage: 1 }, r2: { error: 1 } })
  assert.equal(page.eventCounts.r3, undefined)
  assert.deepEqual(groupWhere.runId.in, ['r1', 'r2'])
  assert.ok(!JSON.stringify(page.eventCounts).includes('other'))
})
