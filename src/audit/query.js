/**
 * 审计查询的公共部件：**页码分页**与时间窗。
 *
 * ── 为什么这里不用仓库里那套游标翻页 ────────────────────────────────────
 *
 * 会话列表、用量表用的是 keyset（游标）分页，理由是那些表按"最近更新"排、
 * 每说一句话就有一行跳到最前面 —— OFFSET 会整体右移，翻页时偶尔少一条。
 *
 * 审计台账不一样：它**只追加、从不更新**，行一旦写进去，相对顺序就固定了。
 * 而查询契约要的是 `page` / `pageSize` 与一个 `total`（"一共 382 条"），
 * 那是游标给不出的东西 —— 游标只知道"还有没有下一页"。
 * 于是这里用 OFFSET + COUNT，两者都是审计表上最便宜的一类查询
 * （append-only 表没有 UPDATE 造成的行移动）。
 *
 * ── 分页参数坏了怎么办 ──────────────────────────────────────────────────
 *
 * **收口，不报错**（与 usage-store 的 resolveSince 同一个态度）：`page=0`、
 * `pageSize=9999`、`page=abc` 都是地址栏里手打出来的，回一条 400 只会让人
 * 多点一次。而枚举值（objectType / action / status）反过来**必须报错** ——
 * 拼错一个字母就静默回全部记录，读的人会以为"这个人改过这么多东西"。
 */
import { Errors } from '../errors.js'

export const PAGE_DEFAULT = 20
export const PAGE_SIZE_MAX = 100

/**
 * 页码与页大小。
 *
 * @returns {{page: number, pageSize: number, skip: number, take: number}}
 *   `take` 是 Prisma 要的条数；`skip` 是偏移。
 */
export function normalizePage({ page, pageSize } = {}) {
  const wanted = Number(page)
  const size = Number(pageSize)
  const cleanPage = Number.isFinite(wanted) && wanted >= 1 ? Math.floor(wanted) : 1
  const cleanSize = Number.isFinite(size) && size >= 1
    ? Math.min(Math.floor(size), PAGE_SIZE_MAX)
    : PAGE_DEFAULT
  return {
    page: cleanPage,
    pageSize: cleanSize,
    skip: (cleanPage - 1) * cleanSize,
    take: cleanSize,
  }
}

/**
 * 时间窗。**非法时间直接 400**，不退回"不限" ——
 * 一个打错的 `startTime` 退回成"从最早开始"，在审计页上就是"这个人看过全部"。
 *
 * @returns {{start: Date|null, end: Date|null}}
 */
export function parseTimeRange({ startTime, endTime } = {}) {
  const parse = (raw, label) => {
    if (raw === null || raw === undefined || String(raw).trim() === '') return null
    const text = String(raw).trim()
    const at = new Date(text)
    if (Number.isNaN(at.getTime())) throw Errors.badRequest(`${label} 不是合法的 ISO8601 时间`)
    return at
  }
  const start = parse(startTime, 'startTime')
  const end = parse(endTime, 'endTime')
  if (start && end && start > end) throw Errors.badRequest('startTime 不能晚于 endTime')
  return { start, end }
}

/** 白名单收口：值不在清单里就是 400，并回可选项（前端据此提示，而不是猜） */
export function assertEnum(raw, allowed, label) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return ''
  const value = String(raw).trim()
  if (!allowed.includes(value)) throw Errors.badRequest(`${label} 只能是 ${allowed.join(' | ')}`)
  return value
}

/** 一个查询串里的文本筛选。空白串 = 不筛（`?operator=` 是地址栏的常态） */
export function text(raw) {
  return String(raw ?? '').trim()
}

/**
 * Prisma 的 JSON 列回的是 JS 值；`null` 与"没有这个键"对前端是同一件事（画"—"）。
 * 这里只把 undefined 收成 null，别的原样 —— 值本身在写入时已经脱敏过。
 */
export function jsonOrNull(value) {
  return value === undefined ? null : value
}
