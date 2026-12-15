/**
 * GenUI 载荷守卫（轻量，无 @json-render 依赖）。
 *
 * 库本身不做 props 校验、也不认识 schemaVersion：非法载荷要么被静默吞成空白、
 * 要么渲染出半张表单。所以进入渲染器之前先在这里判一次，失败就降级成文字。
 */
import { GENUI_SCHEMA_VERSION, validateInteraction } from './shared.js'

/**
 * GenUI 卡片生命周期状态（后端历史 overlay 只输出这 4 个；前端仍做防御）。
 * 只有明确等于 'pending' 才允许交互，缺失/未知值绝不能回落成可提交。
 */
export const GENUI_STATUSES = ['pending', 'submitted', 'cancelled', 'invalidated']

/**
 * 生命周期状态守卫。
 *
 * - 'pending' → 可交互
 * - 'submitted' / 'cancelled' / 'invalidated' → 只读展示
 * - 缺失 / 未知 / 非字符串 → 降级为失效（只读、不绑定 action），并给出降级原因
 *
 * @returns {{ok: boolean, status: string, interactive: boolean, reason?: string}}
 */
export function checkGenuiStatus(payload) {
  const status = payload?.status
  if (status === 'pending') return { ok: true, status: 'pending', interactive: true }
  if (status === 'submitted' || status === 'cancelled' || status === 'invalidated') {
    return { ok: true, status, interactive: false }
  }
  const reason = status === undefined || status === null || status === ''
    ? '表单缺少生命周期状态（status），已按失效处理'
    : `未知的表单状态（status=${String(status)}），已按失效处理`
  return { ok: false, status: 'invalidated', interactive: false, reason }
}

/**
 * @returns {{ok: true, payload: object} | {ok: false, reason: string}}
 */
export function checkInteraction(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, reason: '表单数据缺失' }
  }
  if (payload.schemaVersion !== GENUI_SCHEMA_VERSION) {
    return { ok: false, reason: `不支持的表单版本（schemaVersion=${String(payload.schemaVersion)}）` }
  }
  const checked = validateInteraction(payload)
  if (!checked.ok) {
    return { ok: false, reason: checked.errors[0]?.message || '表单数据不符合契约' }
  }
  const spec = payload.spec
  if (!spec || typeof spec !== 'object' || typeof spec.root !== 'string' || !spec.elements || typeof spec.elements !== 'object') {
    return { ok: false, reason: '表单渲染定义缺失' }
  }
  return { ok: true, payload }
}
