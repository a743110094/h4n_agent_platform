/**
 * 管理审计的查询接口：`/v1/admin/audit/operations*` 与 `/v1/admin/audit/task-runs*`。
 *
 * ── 与 `/v1/admin/audit` 的关系 ─────────────────────────────────────────
 *
 * 那条老接口（`{ events }` + 游标）还在，它读的是 ap_audit_event —— "谁调了哪个接口"。
 * 这一块回答的是另一组问题：**"谁的什么东西被改成了什么"**（operations）与
 * **"任务跑成什么样了"**（task-runs）。三张表、三种问题，不合并：
 * 把它们塞进一个 `events` 数组的话，前端每画一行都要先判断这条是什么。
 *
 * ── 鉴权 ────────────────────────────────────────────────────────────────
 *
 * 与 `/v1/admin/*` 其余部分完全一致：调用方（server.js）在鉴权之后才把请求交进来，
 * 这一块只再判一次管理员。**不引入第二套权限模型** —— 今天没有"审计员"这个角色，
 * 而自造一个会立刻变成"管理员看不到、审计员改不了"的两套口径。
 *
 * ── 分页 ────────────────────────────────────────────────────────────────
 *
 * `page` / `pageSize` + `total`（见 src/audit/query.js 文件头为什么不用游标）。
 * 响应形状 `{ items, total, page, pageSize }` 与前端契约一致。
 */
import { Errors } from '../../errors.js'
import { assertEnum, normalizePage, parseTimeRange, text } from '../../audit/query.js'
import { ACTIONS, OBJECT_TYPES } from '../../audit/operations.js'
import { TASK_TYPES } from '../../audit/task-runs.js'
import { createUserDirectory } from '../../identity/user-directory.js'
import { PAGE_MAX } from '../../persistence/page.js'

const TASK_STATUSES = ['success', 'failed']

/**
 * @param {object} deps
 * @param {object|null} deps.operations  src/audit/operations.js
 * @param {object|null} deps.taskRuns    src/audit/task-runs.js
 * @param {object} deps.users            账号存储。要它来判管理员，与其余管理接口同一个判据
 */
export function createAuditRoutes({
  operations = null, taskRuns = null, users = null, userDirectory = null, logger = console,
}) {
  const directory = userDirectory || createUserDirectory({ users, logger })

  async function withOperationIdentity(items) {
    const ids = []
    for (const item of items) {
      if (item.operatorId) ids.push(item.operatorId)
      if (String(item.objectType || '').startsWith('account') && item.objectId) ids.push(item.objectId)
    }
    const found = await directory.resolve(ids)
    return items.map((item) => {
      const currentOperator = found.get(item.operatorId)
      const operatorName = item.operatorName && item.operatorName !== item.operatorId
        ? item.operatorName
        : currentOperator?.displayName || '未知用户'
      const enriched = {
        ...item,
        operatorIdentity: {
          id: item.operatorId || '',
          displayName: operatorName,
          avatarUrl: currentOperator?.avatarUrl || '',
        },
      }
      if (String(item.objectType || '').startsWith('account') && item.objectId) {
        const currentObject = found.get(item.objectId)
        const objectName = item.objectName && item.objectName !== item.objectId
          ? item.objectName
          : currentObject?.displayName || '未知用户'
        enriched.objectIdentity = {
          id: item.objectId,
          displayName: objectName,
          avatarUrl: currentObject?.avatarUrl || '',
        }
      }
      return enriched
    })
  }

  async function withTaskRunIdentity(items) {
    const ids = items.map(item => item.triggeredBy)
      .filter(id => id && !['schedule', 'cloud'].includes(id))
    const found = await directory.resolve(ids)
    return items.map((item) => {
      const special = item.triggeredBy === 'schedule' ? '定时触发'
        : item.triggeredBy === 'cloud' ? '云端调度' : ''
      const current = found.get(item.triggeredBy)
      const operatorIdentity = special
        ? { id: item.triggeredBy, displayName: special, avatarUrl: '' }
        : current || { id: item.triggeredBy || '', displayName: '未知用户', avatarUrl: '' }
      return { ...item, operatorName: operatorIdentity.displayName, operatorIdentity }
    })
  }

  async function matchingUserIds(search) {
    if (!search || typeof users?.page !== 'function') return []
    const ids = []
    let cursor = ''
    for (;;) {
      const found = await users.page({ cursor, limit: PAGE_MAX, search })
      ids.push(...(found.items || []).map(user => user.username).filter(Boolean))
      if (!found.hasMore || !found.nextCursor) break
      cursor = found.nextCursor
    }
    return [...new Set(ids)]
  }

  return async function handleAuditRoutes({ req, res, url, subject, sendJson }) {
    /**
     * 前缀匹配到这里是安全的：`/v1/admin/` 那一整块已经判过登录，
     * 而这一段只多判一次管理员。次序（先 admin 再这里）由 server.js 保证。
     */
    if (!url.pathname.startsWith('/v1/admin/audit/')) return false
    if (req.method !== 'GET') throw Errors.notFound('没有这个接口')
    /**
     * dev 鉴权模式没有账号表 —— 那时没有"管理员"这回事，也就没有人能查审计。
     * 不判的话，`users.get` 会在 null 上抛，表现成 500 而不是一句说得清的话。
     * 与 accounts.js 里其余 `/v1/admin/*` 同一句提示。
     */
    if (!users) throw Errors.notFound('本部署未启用账号存储（AUTH_MODE 不是 password）')

    const me = await users.get(subject.username)
    if (me?.role !== 'admin') throw Errors.forbidden('需要管理员权限')

    const rest = url.pathname.slice('/v1/admin/audit/'.length)
    const [kind, id] = rest.split('/')
    if (id && rest.split('/').length > 2) throw Errors.notFound('没有这个接口')

    if (kind === 'operations') {
      if (!operations) throw Errors.notFound('审计存储未启用')
      if (id) {
        const found = await operations.get(decodeURIComponent(id))
        // 不区分"不存在"与"没有权限"：这一层只有管理员，没别的可区分
        if (!found) throw Errors.notFound('审计记录不存在')
        const [enriched] = await withOperationIdentity([found])
        return sendJson(res, 200, enriched)
      }
      const params = url.searchParams
      const { start, end } = parseTimeRange({
        startTime: params.get('startTime'),
        endTime: params.get('endTime'),
      })
      const found = await operations.page({
        operator: text(params.get('operator')),
        objectType: assertEnum(params.get('objectType'), OBJECT_TYPES, 'objectType'),
        object: text(params.get('object')),
        action: assertEnum(params.get('action'), ACTIONS, 'action'),
        start,
        end,
        page: normalizePage({ page: params.get('page'), pageSize: params.get('pageSize') }),
      })
      return sendJson(res, 200, listBody({
        ...found, rows: await withOperationIdentity(found.rows),
      }, params))
    }

    if (kind === 'task-runs') {
      if (!taskRuns) throw Errors.notFound('运行记录存储未启用')
      if (id) {
        const found = await taskRuns.get(decodeURIComponent(id))
        if (!found) throw Errors.notFound('运行记录不存在')
        const [enriched] = await withTaskRunIdentity([found])
        return sendJson(res, 200, enriched)
      }
      const params = url.searchParams
      const { start, end } = parseTimeRange({
        startTime: params.get('startTime'),
        endTime: params.get('endTime'),
      })
      const operator = text(params.get('operator'))
      const found = await taskRuns.page({
        taskId: text(params.get('taskId')),
        taskType: assertEnum(params.get('taskType'), TASK_TYPES, 'taskType'),
        status: assertEnum(params.get('status'), TASK_STATUSES, 'status'),
        operator,
        operatorIds: await matchingUserIds(operator),
        start,
        end,
        page: normalizePage({ page: params.get('page'), pageSize: params.get('pageSize') }),
      })
      return sendJson(res, 200, listBody({
        ...found, rows: await withTaskRunIdentity(found.rows),
      }, params))
    }

    throw Errors.notFound('没有这个接口')
  }
}

/**
 * 列表响应。**分页参数回的是收口之后的值**，不是请求里那个：
 * 一次 `pageSize=9999` 被压到 100 之后，界面要知道"这一页为什么只有 100 条"，
 * 而它只能从响应里那个数看出来。
 */
function listBody(found, params) {
  const { page, pageSize } = normalizePage({ page: params.get('page'), pageSize: params.get('pageSize') })
  return { items: found.rows, total: found.total, page, pageSize }
}
