/**
 * 审计台账的纯逻辑：筛选参数、前后值对照、耗时文案。
 *
 * 单独一个文件，理由与 lib/route.js 相同：这些是**有明确输入输出**的规则，
 * 放进 store 就只能连着一张表一起测。放在这里之后，`node --test` 直接跑，
 * 不需要浏览器（见 web/test/audit.test.js）。
 *
 * 这里不 import 任何东西 —— 包括 vue。一旦它开始依赖界面状态，
 * 就又变成"只能起一个浏览器才验得了"的东西了。
 */

/**
 * 三种模式各自的筛选键。拼参只认这份白名单：多带一个键就是多一个服务端要防的输入。
 *
 * `settings` 读的是旧 `/v1/admin/audit`（ap_audit_event，"谁调了哪个接口"），
 * 与另外两种读 `ap_admin_audit_operation` / `ap_cloud_task_run` 的表不是一回事 ——
 * 系统配置的变更只落在前者，台账写入点没有覆盖它。所以它的筛选键是
 * actor / action / from / to，时间窗用 from / to 而不是 startTime / endTime。
 */
const FILTER_KEYS = {
  operations: ['operator', 'objectType', 'object', 'action', 'startTime', 'endTime'],
  taskRuns: ['taskId', 'taskType', 'status', 'operator', 'startTime', 'endTime'],
  settings: ['actor', 'action', 'from', 'to'],
}

const TIME_KEYS = new Set(['startTime', 'endTime', 'from', 'to'])

/**
 * `datetime-local` 的值（`2026-12-14T08:30`，浏览器本地时间、没有时区）→ ISO8601 UTC。
 *
 * 解析不了的一律丢掉：把它原样发出去，服务端要么回 400，要么按另一种解释去筛 ——
 * 后者更糟，界面上看起来像是"这段时间确实没有记录"。
 */
function toIsoUtc(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}

/**
 * 筛选对象 → 查询参数。
 *
 * 文本去空格、空串不传（服务端把空串当"不筛"也行，但地址和日志里一串 `&operator=` 只会更难读）；
 * 时间转 ISO UTC；`page` / `pageSize` 永远显式带上 —— 服务端有默认值，但界面靠回显的
 * `page` 判断"被夹到第几页"，不传就少一个可以对齐的字段。
 */
export function auditFilterParams(mode, filters, { page = 1, pageSize = 20, limit } = {}) {
  const params = {}
  for (const key of FILTER_KEYS[mode] || FILTER_KEYS.operations) {
    const raw = filters?.[key]
    if (TIME_KEYS.has(key)) {
      const iso = toIsoUtc(raw)
      if (iso) params[key] = iso
      continue
    }
    const text = String(raw ?? '').trim()
    if (text) params[key] = text
  }
  /**
   * `settings` 走旧接口，它只认 `limit`（游标分页，没有 page / pageSize）。
   * 发 `page=3&pageSize=20` 过去不会报错，只会被静默忽略 —— 然后界面以为
   * 自己翻到了第 3 页，而服务端每次都回第一页。所以这里分开写。
   */
  if (mode === 'settings') {
    params.limit = Math.max(1, Math.floor(Number(limit ?? pageSize) || pageSize))
  } else {
    params.page = page
    params.pageSize = pageSize
  }
  return params
}

/**
 * 旧 `/v1/admin/audit` 回 `{ events }`（游标，没有 total / page）。系统配置台账
 * 把这一批事件按 `pageSize` 在**前端**切片：拿一个整页 + 探测有没有下一条来判断
 * "下一页"是否可用。切片是纯函数，`node:test` 直接跑，不必起浏览器。
 *
 * @param {Array} events 服务端回的整批事件（本页，外加最多一条用于探测）
 * @param {number} page  当前页码，从 1 起
 * @param {number} pageSize 每页条数
 * @returns {{ items: Array, hasNext: boolean }}
 */
export function pageAuditEvents(events, page, pageSize) {
  const size = Math.max(1, Math.floor(Number(pageSize) || 20))
  const start = (Math.max(1, Math.floor(Number(page) || 1)) - 1) * size
  const list = Array.isArray(events) ? events : []
  return { items: list.slice(start, start + size), hasNext: list.length > start + size }
}

/**
 * `before` / `after` → 逐字段对照。
 *
 * 键取两侧的并集，所以**只在一边出现的字段也会列出来**（新增/删除同样是一次变更，
 * 藏起来就成了"这次操作什么都没改"）。排序固定按字段名，两次打开同一份详情
 * 不会因为对象键的顺序不同而跳来跳去。
 *
 * 缺省与 `null` 一律落成 `null`，由界面写成 `—`：接口约定用 `null` 表示"不适用"，
 * 但 `undefined`（字段根本不在对象里）也必须走到同一个显示分支。
 */
export function diffBeforeAfter(before, after) {
  const left = before && typeof before === 'object' ? before : {}
  const right = after && typeof after === 'object' ? after : {}
  const fields = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort()
  return fields.map(field => ({
    field,
    before: left[field] ?? null,
    after: right[field] ?? null,
  }))
}

/**
 * 任务运行的耗时。与 formatTurnStats 同一口径（一分钟以内给一位小数），
 * 但它只输出时长本身，因为表格里那一格没有别的字要拼。
 */
export function formatAuditDuration(ms) {
  /**
   * `null` / `undefined` / 空串先摘掉再转数字：`Number(null)` 是 0，
   * 直接转的话"没记录耗时"会显示成「0 毫秒」—— 那看起来是一次跑完了的运行。
   */
  if (ms === null || ms === undefined || ms === '') return '—'
  const value = Number(ms)
  if (!Number.isFinite(value) || value < 0) return '—'
  if (value < 1000) return `${Math.round(value)} 毫秒`
  if (value < 60000) return `${(value / 1000).toFixed(1)} 秒`
  return `${Math.floor(value / 60000)} 分 ${Math.round((value % 60000) / 1000)} 秒`
}
