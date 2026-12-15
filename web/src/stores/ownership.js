/**
 * 异步动作（发消息、压缩）发起前的归属快照。
 *
 * 刷新模型清单可能等上几百毫秒甚至更久。这段等待里用户可能切会话、切账号、
 * 切项目、切智能体，或者在输入框里继续编辑、增删附件。动作真正落地前必须确认
 * 这些都没有变：否则会把 A 的文本/附件交给 B，或者清掉用户刚写的新输入。
 *
 * 用单调递增的 epoch 而不是只比较当前值：切走再切回同一会话、同一个项目时，
 * 字段看起来一样，但用户已经离开过一次，旧动作必须取消。
 */
import { watch } from 'vue'

import { state } from './state.js'

let ownerEpoch = 0
let editorEpoch = 0
const ownerListeners = new Set()

function ownerFields() {
  return [
    state.activeKey,
    state.user?.username || '',
    state.account?.username || '',
    Boolean(state.needLogin),
    state.projectId,
    state.agentId,
  ]
}

function editorFields() {
  return [
    state.draft,
    state.composerContext,
    ...state.attachments.map((item) => item),
  ]
}

function changed(a, b) {
  return a.length !== b.length || a.some((value, index) => value !== b[index])
}

let previousOwner = ownerFields()
let previousEditor = editorFields()

watch(
  () => ownerFields(),
  (fields) => {
    // 只看真正变化的字段：初始化或无关变化不应该无谓地把动作取消
    if (!changed(previousOwner, fields)) return
    ownerEpoch += 1
    previousOwner = fields
    for (const listener of ownerListeners) listener()
  },
  { flush: 'sync' },
)

// 草稿、元素引用和附件每次变更都算一次编辑：即使随后改回原值也不再算"同一份输入"
watch(
  () => editorFields(),
  (fields) => {
    if (!changed(previousEditor, fields)) return
    editorEpoch += 1
    previousEditor = fields
  },
  { flush: 'sync' },
)

/** 归属变化通知：用于立刻取消 UI 上属于旧归属的进行中动作 */
export function onOwnerChange(listener) {
  ownerListeners.add(listener)
  return () => ownerListeners.delete(listener)
}

export function captureOwner() {
  return {
    ownerEpoch,
    editorEpoch,
    activeKey: state.activeKey,
    username: state.user?.username || '',
    accountUsername: state.account?.username || '',
    needLogin: Boolean(state.needLogin),
    projectId: state.projectId,
    agentId: state.agentId,
  }
}

/** 归属（会话 / 账号 / 项目 / 智能体）是否仍是发起时那一份 */
export function isOwnerCurrent(owner) {
  return owner.ownerEpoch === ownerEpoch &&
    state.activeKey === owner.activeKey &&
    (state.user?.username || '') === owner.username &&
    (state.account?.username || '') === owner.accountUsername &&
    Boolean(state.needLogin) === owner.needLogin &&
    state.projectId === owner.projectId &&
    state.agentId === owner.agentId
}

/** 发送专用：归属没变，且草稿 / 引用元素 / 附件也没有被继续编辑 */
export function isComposerCurrent(owner) {
  return isOwnerCurrent(owner) && owner.editorEpoch === editorEpoch
}
