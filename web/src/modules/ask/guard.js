/**
 * 提问载荷守卫（轻量，无渲染器依赖）。
 *
 * 与 genui/guard.js 同一套思路：非法载荷宁可降级成文字，也不要渲染出半张提问条。
 */
import { ASK_SCHEMA_VERSION, ASK_STATUSES, validateAskPayload } from './shared.js'

/**
 * 生命周期状态守卫。
 * - 'pending' → 可交互
 * - 其它 / 缺失 / 未知 → 只读降级（不绑定任何 action）
 */
export function checkAskStatus(payload) {
  const status = payload?.status
  if (ASK_STATUSES.includes(status)) {
    return { ok: true, status, interactive: status === 'pending' }
  }
  const reason = status === undefined || status === null || status === ''
    ? '提问缺少生命周期状态（status），已按失效处理'
    : `未知的提问状态（status=${String(status)}），已按失效处理`
  return { ok: false, status: 'invalidated', interactive: false, reason }
}

/**
 * @returns {{ok: true, payload: object} | {ok: false, reason: string}}
 */
export function checkAskPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, reason: '提问数据缺失' }
  }
  if (payload.schemaVersion !== ASK_SCHEMA_VERSION) {
    return { ok: false, reason: `不支持的提问版本（schemaVersion=${String(payload.schemaVersion)}）` }
  }
  if (typeof payload.interactionId !== 'string' || !payload.interactionId) {
    return { ok: false, reason: '提问缺少 interactionId' }
  }
  const checked = validateAskPayload(payload)
  if (!checked.ok) {
    return { ok: false, reason: checked.errors[0]?.message || '提问数据不符合契约' }
  }
  return { ok: true, payload }
}
