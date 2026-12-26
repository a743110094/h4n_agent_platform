/**
 * 任务运行审计：**每次定时 / 云任务运行的结果，包括失败的**。
 *
 * ── 为什么读的是 ap_cloud_task_run，而不是新建一张表 ────────────────────
 *
 * 那张表本来就记着每一次 run：状态、起止时间、错误码、trace id，而且
 * runId 是主键（一次运行只一行）。再建一张"任务运行审计表"等于同一件事记两遍，
 * 两边的状态迟早会对不上 —— 而"审计说成功、主表说失败"这种矛盾没有任何
 * 可用的裁决方式。
 *
 * 所以这里**只读**主表，写入点也不在这一层：run-service 在跑一轮时本来就会
 * `diagnostics.start()` / `finish()`，缺的只是"这是哪条任务、谁触发的"。
 * 那四个字段（task_type / task_id / task_name / triggered_by）跟着 run 一起写进去。
 *
 * ── 为什么 task_type 是判据 ────────────────────────────────────────────
 *
 * 主表里还有普通对话的 run（source=web / api）。它们不是"任务运行"，不该出现在
 * 这个列表里。`task_type IS NOT NULL` 就是那条线；老数据没有这个值，因此
 * 升级之后它们不会突然变成任务运行 —— 那是正确的：那时确实没有任务这个概念。
 */
import { asIso } from './operations.js'
import { normalizePage } from './query.js'
import { redactText, REASON_MAX } from './sanitize.js'

/** 任务类别。`cloud` 今天还没有写入点（异步云任务尚未落地），但契约里有，先收口 */
export const TASK_TYPES = ['scheduled', 'cloud']

/**
 * 主表的状态 → 契约里的两档。
 *
 * 主表的状态是"跑成什么样"（running / ok / error / …），审计要的是
 * "成没成"（success / failed）。中间的映射只在这里做一次：
 *   成功   ok
 *   失败   error 以及其它任何非 ok 的终态
 *   在跑   running —— **不算失败**，也不能算成功，列表里不出现
 *          （一条还在跑的运行没有"结果"可审计；它跑完会变成 ok 或 error）
 */
export function toStatus(raw) {
  const value = String(raw || '')
  if (value === 'ok') return 'success'
  if (value === 'running') return null
  return 'failed'
}

/**
 * @param {object} params
 * @param {import('@prisma/client').PrismaClient} params.client
 */
export function createTaskRunAuditStore({ client }) {
  if (!client?.cloudTaskRun) throw new Error('createTaskRunAuditStore 需要 Prisma cloudTaskRun model')

  /**
   * 列表查询。
   *
   * `status` 是**契约那一档**（success / failed），不是主表的状态字符串：
   * 让调用方去拼 `status: { in: [...] }` 等于把"什么算失败"这件事复制到路由里，
   * 而它一变两边就会不一致。这里翻译。
   */
  async function page({
    taskId = '', taskType = '', status = '', operator = '', operatorIds = [], start = null, end = null, page, pageSize,
  } = {}) {
    // 与 operations.page 同一个理由：内部调用方可能不传分页参数
    const paging = page || normalizePage({ page, pageSize })
    /**
     * 两个 `NOT` 不能各自平铺 —— 后展开的那个会把前一个整个覆盖掉
     * （对象字面量里同名键只留最后一个）。所以状态那两条走 `AND` 数组。
     *
     * 第一条是"还在跑的不出现"：审计要回答的是"跑成什么样"，而一条还在跑的运行
     * 没有结果 —— 它的 status 是 `running`，不在契约的两档里。跑完之后它自己会
     * 变成 success 或 failed，那时才该被看见。
     */
    const operatorClauses = []
    if (operator) {
      operatorClauses.push(
        { triggeredBy: { contains: operator, mode: 'insensitive' } },
        { username: { contains: operator, mode: 'insensitive' } },
      )
    }
    const matchedIds = [...new Set((operatorIds || []).map(String).filter(Boolean))]
    if (matchedIds.length) {
      operatorClauses.push(
        { triggeredBy: { in: matchedIds } },
        { username: { in: matchedIds } },
      )
    }
    const where = {
      taskType: taskType ? taskType : { not: null },
      AND: [{ NOT: { status: 'running' } }, ...statusClauses(status)],
      ...(taskId ? { taskId: { contains: taskId, mode: 'insensitive' } } : {}),
      ...(operatorClauses.length ? { OR: operatorClauses } : {}),
      ...(start || end ? {
        startedAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) },
      } : {}),
    }
    const [total, rows] = await Promise.all([
      client.cloudTaskRun.count({ where }),
      client.cloudTaskRun.findMany({
        where,
        orderBy: [{ startedAt: 'desc' }, { runId: 'desc' }],
        skip: paging.skip,
        take: paging.take,
      }),
    ])
    return { total, rows: rows.map(toListItem) }
  }

  async function get(id) {
    /**
     * 路径上的 {id} 是**行 id**，而主表的主键是 runId —— 审计列表里也必须有一个
     * 稳定的单值标识。runId 就是它：一次运行一个，且与诊断页 / SSE 帧里的一致，
     * 于是"从审计点进诊断"不用再换算一次。
     */
    const row = await client.cloudTaskRun.findUnique({ where: { runId: String(id || '') } })
    if (!row || !row.taskType) return null
    /**
     * 详情 = 列表字段 + errorCode + traceId，**就这些**。
     *
     * 不另给一份 errorMessage：`reason` 已经是同一段文字（脱敏 + 截断后），
     * 再回一遍只会让前端要在两个字段之间猜哪个才是权威的。
     */
    return {
      ...toListItem(row),
      errorCode: row.errorCode || null,
      traceId: row.traceId || null,
    }
  }

  return { page, get }
}

/**
 * 契约的状态 → 主表的 where 片段（`AND` 数组里的条目）。
 *
 * 只认 success / failed（已在路由层收口）；空 = 不限。
 * failed 要**排除 running 与 ok**，而不是"等于 error" ——
 * 主表里任何非 ok 的终态（含将来新增的错误码）在审计视角下都是失败，
 * 写成 `status: 'error'` 会把它们漏掉，而漏掉的表现是"失败的任务查不到"。
 */
function statusClauses(status) {
  if (status === 'success') return [{ status: 'ok' }]
  if (status === 'failed') return [{ NOT: { status: { in: ['ok', 'running'] } } }]
  return []
}

/**
 * 行 → 列表项。字段名按契约。
 *
 * reason 在**列表里也回**（契约的列表项里有它）：一条失败的任务，读的人第一个
 * 问题就是"为什么失败"。但它被截断到 REASON_MAX —— 上游错误体可以是几 MB 的 HTML。
 */
export function toListItem(row) {
  const finishedAt = row.endedAt ? new Date(row.endedAt) : null
  const startedAt = row.startedAt ? new Date(row.startedAt) : null
  return {
    id: row.runId,
    taskId: row.taskId || '',
    taskName: row.taskName || '',
    taskType: row.taskType || '',
    runId: row.runId,
    status: toStatus(row.status) || 'running',
    reason: row.errorMessage ? redactText(row.errorMessage, REASON_MAX) : '',
    startedAt: asIso(startedAt),
    finishedAt: asIso(finishedAt),
    /**
     * 耗时**由服务端算**，不让前端拿两个时间相减：
     * 结束时间可能是空的（还在跑 / 进程被 kill），而 null - date 在前端是 NaN，
     * 界面会显示成 "NaN 秒"。
     */
    durationMs: startedAt && finishedAt ? Math.max(0, finishedAt.getTime() - startedAt.getTime()) : null,
    /**
     * triggeredBy 是原始触发者（'schedule' 或 username）；operatorName 是给人看的那一栏。
     * 到点自动触发没有"人"，这时 operatorName 用一句中文说明 —— 空着的话，
     * 界面上那一格与"数据缺失"长得一样。
     */
    triggeredBy: row.triggeredBy || '',
    operatorName: row.triggeredBy === 'schedule' ? '定时触发' : (row.triggeredBy || ''),
  }
}
