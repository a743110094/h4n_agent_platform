/**
 * Agent（带专长技能的角色）。
 *
 * ── 与项目的区别 ────────────────────────────────────────────────────────
 *
 * 项目是"一组对话 + 一份长期指令"，agent 是"一个角色 + 它带的技能与工具"。
 * 两者的选择都记盘，但生效范围不同：
 *
 *   项目  切了就换工作面 —— 会话列表按它过滤，新对话自动归进去
 *   agent 只决定**新对话**用哪个角色。已有会话的 agent 在服务端钉死了
 *         （会话表上的 agent_id / agent_version），前端改了也不会回头生效
 *
 * 所以换 agent 要开一条新对话（和历史对话是按旧角色产生的），这一点在界面上说清楚。
 *
 * ── 为什么版本号要从前端带回去 ──────────────────────────────────────────
 *
 * 保存走乐观锁：`updateAgent` 必须带上"我读到的第几版"。两个人（或两个标签页）
 * 同时改同一份时，后提交的那个会拿到 409 和当前版本号 —— 那时候**不能自动重试**，
 * 因为自动重试等于把对方刚写的内容盖掉。这里的做法是把它当一次明确的失败报出来，
 * 让用户自己决定要不要在对方的基础上改。
 */
import { watch } from 'vue'
import { api } from '../lib/api.js'
import { reportLoadError, showBanner } from './ui.js'
import { AGENT_KEY, state } from './state.js'
import { startNewSession } from './sessions.js'

/** 当前选中的 agent 头记录。空串或查不到时返回 null（= 通用 agent） */
export function currentAgent() {
  const list = !state.agentId || state.agentId.startsWith('market_') ? state.marketAgents : state.agents
  return list.find(agent => agent.id === state.agentId) || null
}

let refreshSequence = 0
// Both private cards and the market's ownership/usage fields are account-scoped.
watch(() => state.user?.username, () => {
  ++refreshSequence
  state.targetStatus = null
  state.agents = []
  state.marketAgents = []
  state.agentMarketStatus = 'idle'
  state.marketUsageHistoryPartial = false
  state.usageHistoryPartial = false
  state.presetUsageCount = null
}, { flush: 'sync' })
export async function refreshAgents() {
  const sequence = ++refreshSequence
  const id = state.targetAgentId
  state.targetStatus = null
  if (!state.features.agents) return
  const user = state.user?.username
  const current = () => sequence === refreshSequence && user === state.user?.username
  const resetMissing = list => {
    if (state.pendingNew && state.agentId && !list.some(agent => agent.id === state.agentId)) {
      state.agentId = ''
      localStorage.removeItem(AGENT_KEY)
    }
  }
  state.agentMarketStatus = 'loading'
  await Promise.all([loadMarket(), loadPrivate()])
  if (!id || !current() || id !== state.targetAgentId) return
  const cards = id.startsWith('market_') ? state.marketAgents : state.agents
  const card = cards.find(agent => agent.id === id)
  if (card) {
    state.targetStatus = card.archived ? 'archived' : 'available'
    return
  }
  try {
    const { status } = await api.agentAccess(id)
    if (current() && id === state.targetAgentId) state.targetStatus = status
  } catch {
    if (current() && id === state.targetAgentId) state.targetStatus = 'failed'
  }

  async function loadMarket() {
    try {
      const data = await api.agentMarket()
      if (!current()) return
      if (!Array.isArray(data?.agents)) throw Error('无市场数据')
      state.marketAgents = data.agents
      state.marketUsageHistoryPartial = Boolean(data.usageHistoryPartial)
      state.agentMarketStatus = 'ready'
      if (state.agentId.startsWith('market_')) resetMissing(data.agents)
    } catch {
      if (!current()) return
      state.marketAgents = []
      state.agentMarketStatus = 'unavailable'
    }
  }
  async function loadPrivate() {
    try {
      const { agents, presetUsageCount, usageHistoryPartial } = await api.listAgents()
      if (!current()) return
      state.usageHistoryPartial = Boolean(usageHistoryPartial)
      state.presetUsageCount = presetUsageCount ?? null
      state.agents = agents || []
      if (!state.agentId.startsWith('market_')) resetMissing(state.agents)
    } catch (error) {
      if (current()) {
        if (id && !id.startsWith('market_')) state.agents = []
        reportLoadError('智能体应用列表加载失败', error)
      }
    }
  }
}

/**
 * 换新对话要用的 agent。
 *
 * 与 switchProject 不同，它**不过滤会话列表** —— agent 不是分组维度，
 * 一条对话属于谁看的是会话自己的 agent_id。所以这里只记选择并开一条新对话。
 */
export function switchAgent(agentId) {
  if (state.live) return
  setAgent(agentId)
  // 换角色就是换一个人接着说话，停在原来那条对话上会很困惑
  startNewSession()
}

/**
 * 只记录选择，不开新对话。
 *
 * 给"打开一条已有会话"用：选择器要显示这条对话真正在用的角色，
 * 否则它会一直是"通用 agent"，而旁边那条会话明明是问数助手开的。
 * 不落盘 —— 那是 `switchAgent` 的事，它代表用户明确选了下一个角色。
 */
export function setAgent(agentId) {
  state.agentId = agentId || ''
}

/**
 * 读某一版。面板打开时用它拿正文（列表只有头记录，没有 systemPrompt/技能/工具）。
 *
 * @returns {Promise<object|null>} 含 content 的完整记录，失败回 null
 */
export async function loadAgent(agentId = state.agentId, version) {
  if (!agentId || agentId.startsWith('market_')) return null
  try {
    const { agent } = await api.getAgent(agentId, version)
    return agent || null
  } catch (error) {
    reportLoadError('智能体应用读取失败', error)
    return null
  }
}

/** 新建只更新个人列表，不切换聊天。 */
export async function createAgent(name, mcpServerIds = []) {
  if (!name?.trim()) return { ok: false, error: '请填写智能体应用名称。' }
  try {
    const { agent } = await api.createAgent({ name: name.trim(), mcpServerIds })
    await refreshAgents()
    return { ok: true, agent }
  } catch (error) {
    return { ok: false, error: error.message || '创建失败，请稍后重试。' }
  }
}

/**
 * 保存一版新的。
 *
 * @param {string} agentId
 * @param {object} patch  只放改动的字段（name/description/systemPrompt/skills/tools/archived）
 * @param {number} version 读到的版本号 —— 缺了服务端会直接 400
 * @returns {Promise<{ok: boolean, conflict?: boolean}>} conflict 时调用方刷新后重来
 */
export async function saveAgent(agentId, patch, version) {
  if (!agentId) return { ok: false }
  try {
    await api.updateAgent(agentId, { ...patch, version })
    await refreshAgents()
    return { ok: true }
  } catch (error) {
    // 409 = 别人先改了。**不自动重试**，那等于把对方的内容盖掉
    if (error.status === 409) {
      await refreshAgents()
      return { ok: false, conflict: true, currentVersion: error.details?.currentVersion }
    }
    showBanner(`保存智能体应用失败：${error.message}`)
    return { ok: false }
  }
}

export async function deleteAgent(agentId = state.agentId) {
  if (!agentId) return false
  try {
    await api.deleteAgent(agentId)
    await refreshAgents()
    return true
  } catch (error) {
    showBanner(`删除智能体应用失败：${error.message}`)
    return false
  }
}
