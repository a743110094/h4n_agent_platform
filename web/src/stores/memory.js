/**
 * 记忆管理：个人记忆 / 项目记忆 / 会话记忆。
 *
 * ── 三层不是三个功能，是同一种东西的三个作用域 ──────────────────────────
 *
 *   个人  scope=''           —— 这个人所有对话都带
 *   项目  scope=projectId    —— 只有这个项目下的对话带
 *   会话  scope=sessionKey   —— 只属于当前这条对话，会话删了就没了
 *
 * 会话是"临时"的落脚点：本次对话里冒出来的事，先记在最下面一层，确认它长期成立
 * 再一键「加入项目记忆」或「加入个人记忆」。项目记忆也能再往上一键加入个人记忆。
 * 提升走服务端 `/v1/memory/promote`：合并去重与抓取、工具写入用的是同一套规则。
 *
 * ── 为什么按行解析而不是让后端出结构化列表 ──────────────────────────────
 *
 * 记忆落盘就是一份 markdown，模型读到的和这里解析出来的是同一份文本。
 * 后端再出一份结构化清单，等于两套"什么算一条事实"的定义，迟早走偏。
 */
import { api } from '../lib/api.js'
import { state } from './state.js'
import { showBanner } from './ui.js'

export const MEMORY_SCOPES = ['personal', 'project', 'session']

export const SCOPE_LABEL = {
  personal: '个人记忆',
  project: '项目记忆',
  session: '会话记忆',
}

/** 一条事实一行 `- (YYYY-MM-DD) 内容`，与后端 notebook.js 的行语法一致 */
const BULLET_RE = /^\s*[-*]\s+(?:\((\d{4}-\d\d-\d\d)\)\s*)?(.*)$/

export function parseFacts(content) {
  const facts = []
  for (const line of String(content || '').split('\n')) {
    const match = BULLET_RE.exec(line)
    if (!match || !match[2].trim()) continue
    const text = match[2].trim()
    facts.push({ date: match[1] || '', text, key: text.toLowerCase() })
  }
  return facts
}

function factsContent(facts) {
  if (!facts.length) return ''
  const lines = facts.map(({ date, text }) => `- ${date ? `(${date}) ` : ''}${text}`)
  return `# Memory\n\n${lines.join('\n')}\n`
}

function today() {
  const date = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 某个作用域的请求参数。project/session 各自缺 id 时返回 null（= 这一层现在不可用） */
export function memoryTarget(scope) {
  if (scope === 'project') return state.projectId ? { projectId: state.projectId } : null
  if (scope === 'session') return state.activeKey ? { sessionKey: state.activeKey } : null
  return {}
}

export function scopeAvailable(scope) {
  return memoryTarget(scope) !== null
}

export function memoryDoc(scope) {
  return state.memoryDocs[scope] || null
}

export function memoryCount(scope) {
  return memoryDoc(scope)?.count || 0
}

export function memoryFacts(scope) {
  return parseFacts(memoryDoc(scope)?.content || '')
}

/**
 * 加载某一层。
 *
 * ⚠️ 不复用 `state.memoryDraft` 那套"用户正在编辑就别覆盖"的防抖：新的界面里
 * 每条事实都是独立操作，没有一整块待保存的文本框，冲突由 revision 当场报出来。
 */
export async function loadMemory(scope = 'personal', force = false) {
  if (!state.features.memory) return
  const target = memoryTarget(scope)
  if (!target) {
    state.memoryDocs[scope] = null
    return
  }
  // 已经加载过又没有明确要求刷新：不重复打接口（三层一起加载时会顺带刷到）
  if (!force && state.memoryDocs[scope]) return
  try {
    const data = await api.getMemory(target)
    state.memoryDocs[scope] = {
      content: data.content || '',
      revision: data.revision || '',
      count: data.count || 0,
    }
    if (scope === 'personal') state.memory = state.memoryDocs.personal
  } catch (error) {
    state.memoryNote = `记忆加载失败：${error.message}`
    state.memoryNoteWarn = true
  }
}

/** 记忆管理页打开时用：三层一起拉，缺 id 的那层留空 */
export async function loadAllMemory(force = false) {
  if (!state.features.memory) return
  state.memoryLoading = true
  try {
    await Promise.all(MEMORY_SCOPES.map((scope) => loadMemory(scope, force)))
  } finally {
    state.memoryLoading = false
  }
}

export function setMemoryScope(scope) {
  state.memoryScope = scope
  if (scopeAvailable(scope) && !memoryDoc(scope)) loadMemory(scope)
}

async function saveMemoryContent(scope, content) {
  const doc = memoryDoc(scope)
  if (!doc) return false
  const target = memoryTarget(scope)
  if (!target) return false
  try {
    const data = await api.saveMemory(target, content, doc.revision)
    state.memoryDocs[scope] = {
      content: data.content || '',
      revision: data.revision || '',
      count: data.count || 0,
    }
    if (scope === 'personal') state.memory = state.memoryDocs.personal
    state.memoryNoteWarn = false
    return true
  } catch (error) {
    if (error.status === 409) {
      // 多半是助手刚在对话里记了一条。不能硬覆盖 —— 先让他看到新的，再决定改不改
      state.memoryNote = '记忆在你操作期间被改过了（助手可能刚记了一条），已重新加载。请确认后重试。'
      state.memoryNoteWarn = true
      await loadMemory(scope, true)
    } else {
      showBanner(`保存记忆失败：${error.message}`)
    }
    return false
  }
}

export async function addMemoryFact(scope, text) {
  const content = String(text || '').trim()
  if (!content) return false
  const facts = memoryFacts(scope)
  if (facts.some((fact) => fact.key === content.toLowerCase())) {
    showBanner('这条记忆已经存在')
    return false
  }
  facts.push({ date: today(), text: content, key: content.toLowerCase() })
  return saveMemoryContent(scope, factsContent(facts))
}

export async function updateMemoryFact(scope, fact, text) {
  const content = String(text || '').trim()
  if (!content) return false
  let touched = false
  const facts = memoryFacts(scope).map((item) => {
    if (item.key !== fact.key) return item
    touched = true
    return { date: item.date, text: content, key: content.toLowerCase() }
  })
  if (!touched) return false
  return saveMemoryContent(scope, factsContent(facts))
}

export async function removeMemoryFact(scope, fact) {
  const facts = memoryFacts(scope).filter((item) => item.key !== fact.key)
  return saveMemoryContent(scope, factsContent(facts))
}

/**
 * 把若干条事实从一个作用域提升到另一个。
 *
 * 只发一条请求：服务端负责"读目标 → 去重合并 → 写目标"，中间不会留下
 * "目标写进去了、源没删掉"这种半截状态。`move` 为 false 时源原样保留（默认复制）。
 */
export async function promoteMemoryFacts({ from, to, facts, move = false }) {
  const fromTarget = memoryTarget(from)
  const toTarget = memoryTarget(to)
  if (!fromTarget || !toTarget || !facts.length) return null
  try {
    const result = await api.promoteMemory({
      from: fromTarget,
      to: toTarget,
      items: facts.map((fact) => fact.text),
      move,
    })
    await Promise.all([loadMemory(from, true), loadMemory(to, true)])
    state.memoryNote = result.added
      ? `已加入${SCOPE_LABEL[to]} ${result.added} 条${result.moved ? `，并从${SCOPE_LABEL[from]}移除` : ''}`
      : `这些条目在${SCOPE_LABEL[to]}里已经有了`
    state.memoryNoteWarn = false
    return result
  } catch (error) {
    showBanner(`加入${SCOPE_LABEL[to]}失败：${error.message}`)
    return null
  }
}
