/**
 * pi 会话 JSONL → 可渲染的消息列表。
 *
 * 为什么要有这一层：刷新页面之后历史必须能重现出**和流式时一样**的样子 ——
 * 用户气泡、助手正文、以及中间那些工具调用。pi 存的是 append-only 的 entry 树
 * （message / compaction / label / custom …），把它原样丢给前端，等于让前端
 * 再实现一遍 pi 的会话语义。
 *
 * 输出形状刻意与 SSE 帧对齐（text / tool_call / tool_result 三类信息落在同一个
 * message 对象上），这样前端只有**一套**渲染器：历史和实时走同一条路，
 * 不会出现"刚发完好好的，一刷新就变样"。
 */
import { toolResultPreview } from '../agent/events.js'
import { describeStop } from '../stop-reason.js'
import { validateInteraction, sanitizeValuesForDisplay, GENUI_STATUSES } from '../../shared/genui/fields.js'
import { parseAskControl } from './ask-transcript.js'
import { validateAskInteraction } from '../../shared/ask/questions.js'

/** 一次最多回多少条消息。够看完一段完整对话，又不至于把几百轮的历史一次性灌进浏览器 */
const MAX_MESSAGES = 400

function toMillis(value) {
  if (typeof value === 'number') return value
  const parsed = Date.parse(value || '')
  return Number.isFinite(parsed) ? parsed : 0
}

/** user 消息的 content 可能是字符串，也可能是 text/image 混排的 part 数组 */
function readUserContent(content) {
  if (typeof content === 'string') return { text: content, images: 0 }
  let text = ''
  let images = 0
  for (const part of content || []) {
    if (part?.type === 'text') text += part.text || ''
    else if (part?.type === 'image') images += 1
  }
  return { text, images }
}

/**
 * GenUI 提交/取消控制项的用户消息编码：**整条消息就是一段 JSON**。
 *
 *   {"genuiAnswer":{"interactionId":"gi_x","values":{...}}}
 *   {"genuiAnswer":{"interactionId":"gi_x","cancelled":true}}
 *
 * 仅解析服务端标记的消息。普通用户文本即使逐字相同也不是控制项。
 */
export function parseGenuiControl(text) {
  const raw = String(text || '').trim()
  if (!raw.startsWith('{') || !raw.includes('genuiAnswer')) return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (Object.keys(parsed).length !== 1) return null
  const answer = parsed.genuiAnswer
  if (!answer || typeof answer !== 'object' || typeof answer.interactionId !== 'string' || !answer.interactionId) return null
  if (answer.cancelled === true) {
    if (Object.keys(answer).some((key) => key !== 'interactionId' && key !== 'cancelled')) return null
    return { answer: { interactionId: answer.interactionId, cancelled: true }, summary: `已取消表单（${answer.interactionId}）` }
  }
  if (!answer.values || typeof answer.values !== 'object' || Array.isArray(answer.values)) return null
  if (Object.keys(answer).some((key) => key !== 'interactionId' && key !== 'values')) return null
  return {
    answer: { interactionId: answer.interactionId, values: answer.values },
    summary: `已提交表单（${answer.interactionId}）`,
  }
}

/** 把提交/取消控制项编码成用户消息文本（写入 transcript 的唯一入口） */
export function encodeGenuiControl(answer) {
  const payload = answer.cancelled === true
    ? { interactionId: answer.interactionId, cancelled: true }
    : { interactionId: answer.interactionId, values: answer.values }
  return JSON.stringify({ genuiAnswer: payload })
}

/** 历史里出现过的全部 genui 卡片（按出现顺序，同一 interactionId 只留第一张） */
export function collectGenuiInteractions(messages = []) {
  const out = []
  const seen = new Set()
  for (const message of messages) {
    for (const call of message.toolCalls || []) {
      if (!call?.genui?.interactionId || seen.has(call.genui.interactionId)) continue
      seen.add(call.genui.interactionId)
      out.push(call.genui)
    }
  }
  return out
}

/**
 * 给历史里的 genui 卡片挂上生命周期状态（G1/G2/G7）。
 *
 * 状态来源按权威性：持久化记录（ap_kv，status/values/cancelledAt）> transcript 里的
 * 控制项（兜底：记录被清理但消息还在时仍能显示已提交/已取消）。已提交值只给
 * 展示用的截断副本（单值 ≤200 字符），原始值只留在服务端存储。
 *
 * 纯展示：不触发任何动作。pending 卡片的历史重放由前端按 status 决定是否可交互。
 */
export function applyGenuiStatus(messages = [], recordsById = new Map()) {
  const genuiById = new Map()
  const answers = new Map()
  for (const message of messages) {
    for (const call of message.toolCalls || []) {
      if (call?.genui?.interactionId) genuiById.set(call.genui.interactionId, call.genui)
    }
    const id = message.genuiAnswer?.interactionId
    if (!id) continue
    if (!recordsById.has(id)) answers.set(id, message.genuiAnswer)
  }
  for (const [id, genui] of genuiById) {
    const record = recordsById.get(id)
    const answer = answers.get(id)
    let status = record?.status === 'pending' ? 'pending' : 'invalidated'
    let values
    /**
     * 状态只允许四个值（pending|submitted|cancelled|invalidated）。前端要求"只有明确
     * pending 才可交互" —— 所以存储里出现未知/缺省状态时**不能回落成 pending**，
     * 而是 invalidated（只读失效）。记录不存在（已被清理）才按 transcript 控制项兜底，
     * 两者都没有时不可交互。
     */
    if (record && !GENUI_STATUSES.includes(record.status)) {
      status = 'invalidated'
    } else if (record?.status === 'submitted') { status = 'submitted'; values = record.values }
    else if (record?.status === 'cancelled') status = 'cancelled'
    else if (record?.status === 'invalidated') status = 'invalidated'
    else if (answer?.cancelled === true) status = 'cancelled'
    else if (answer?.values) { status = 'submitted'; values = answer.values }
    genui.status = status
    if (record?.reservedUntil) genui.unconfirmed = true
    if (record?.execution && !record.historySaved) genui.executed = true
    if (status === 'submitted' && values) genui.submittedValues = sanitizeValuesForDisplay(genui.fields, values)
    if (status === 'cancelled') genui.cancelled = true
  }
  return messages
}

/**
 * @param {string} jsonl pi 的会话文件内容
 * @returns {{sessionId: string, messages: Array, checkpoint?: {runId: string, seq: number}}}
 */
export function parseTranscript(jsonl = '') {
  const messages = []
  const callsById = new Map() // toolCallId -> 挂在某条 assistant 上的 toolCall 对象
  let sessionId = ''
  let checkpoint
  let controlId
  let controlKind = ''

  for (const line of String(jsonl || '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue

    let entry
    try {
      entry = JSON.parse(trimmed)
    } catch {
      // 单独一行坏掉不该让整段历史打不开 —— 跳过它，剩下的照常展示
      continue
    }

    if (entry.type === 'custom' && entry.customType === 'ap.genuiAnswer') {
      controlId = entry.data?.interactionId
      controlKind = 'genui'
      continue
    }
    if (entry.type === 'custom' && entry.customType === 'ap.askAnswer') {
      controlId = entry.data?.interactionId
      controlKind = 'ask'
      continue
    }
    if (entry.type === 'custom' && entry.customType === 'ap.runCheckpoint') {
      checkpoint = entry.data
      continue
    }
    if (entry.type === 'session') {
      sessionId = entry.id || sessionId
      continue
    }
    /**
     * 压缩点。**历史本身没有被删掉** —— JSONL 是 append-only，上面那些消息一条不少 ——
     * 被换掉的只是**下一轮发给模型的那份上下文**：这个点之前的对话，模型看到的
     * 是一段摘要。
     *
     * 所以这条分隔线是历史里唯一说得清那件事的东西。没有它，用户看着满屏
     * 完整的对话，却发现模型"忘了"上面聊过的细节 —— 而屏幕上的一切都在说
     * 它不该忘。归因只能落到"这个模型不行"。
     *
     * `tokensBefore` 一起带上：它是"压缩之前上下文有多大"，也就是这条会话
     * 长到了什么程度，比一句干巴巴的"这里压缩过"有用。
     */
    if (entry.type === 'compaction') {
      messages.push({
        role: 'compaction',
        tokensBefore: Number(entry.tokensBefore) || 0,
        timestamp: toMillis(entry.timestamp),
      })
      continue
    }
    // thinking_level_change / model_change / label / custom 等都不进对话流
    if (entry.type !== 'message') continue

    const message = entry.message
    if (!message?.role) continue
    const timestamp = toMillis(entry.timestamp) || message.timestamp || 0

    if (message.role === 'user') {
      const { text, images } = readUserContent(message.content)
      const control = controlId
        ? (controlKind === 'ask' ? parseAskControl(text) : parseGenuiControl(text))
        : null
      const marked = control && control.answer.interactionId === controlId
      // 种类要在清空**之前**留一份：下面拼消息时还要用它决定挂 askAnswer 还是 genuiAnswer
      const kind = controlKind
      controlId = undefined
      controlKind = ''
      if (!text.trim() && !images) continue
      /**
       * GenUI 的提交/取消以**结构化控制项**进入用户消息（JSON 编码）。
       * 它不是用户自然语言 —— 拆出来挂在 user 消息的 `genuiAnswer` 上，text 里只留
       * 可读的一句摘要（或不留），前端据此给对应卡片置 submitted/cancelled。
       * 历史解析必须认得出它，否则会把它当普通文本渲染成用户气泡。
       */
      if (marked) {
        messages.push({
          role: 'user',
          text: control.summary,
          images,
          timestamp,
          ...(kind === 'ask' ? { askAnswer: control.answer } : { genuiAnswer: control.answer }),
        })
        continue
      }
      messages.push({ role: 'user', text, images, timestamp })
      continue
    }

    if (message.role === 'assistant') {
      let text = ''
      let thinking = ''
      const toolCalls = []
      for (const part of message.content || []) {
        if (part?.type === 'text') text += part.text || ''
        else if (part?.type === 'thinking') thinking += part.thinking || ''
        else if (part?.type === 'toolCall') {
          const call = {
            toolCallId: part.id,
            toolName: part.name,
            args: part.arguments || {},
            // 结果由后面的 toolResult 条目回填。一直是 pending 说明那轮跑到一半断了
            pending: true,
          }
          toolCalls.push(call)
          if (part.id) callsById.set(part.id, call)
        }
      }
      // 与实时那条路（agent/events.js）共用同一个函数：否则同一轮对话刷新前后
      // 显示的提示会不一样 —— 跟 turnStats 是同一个教训。
      const { error: errorMessage, warning } = describeStop(message)
      if (!text.trim() && !thinking.trim() && !toolCalls.length && !errorMessage && !warning) continue
      messages.push({
        role: 'assistant',
        text,
        thinking,
        toolCalls,
        model: message.model || '',
        usage: message.usage || null,
        error: errorMessage,
        warning,
        timestamp,
      })
      continue
    }

    if (message.role === 'toolResult') {
      const call = callsById.get(message.toolCallId)
      if (!call) continue // 结果找不到对应的调用（会话被截断过），丢掉而不是凭空造一条
      call.pending = false
      call.isError = Boolean(message.isError)
      Object.assign(call, toolResultPreview({ content: message.content }))
      /**
       * GenUI 结构化载荷来自 toolResult 的 `details`（pi 原样落盘，不经 preview 截断）。
       * 挂在发起它的那次 toolCall 上（call.genui），与 SSE 的 genui 帧同一份形状。
       * 形状不合契约或没有 interactionId 的丢弃（G8）。
       */
      const genui = message.details?.genui
      if (genui && validateInteraction(genui).ok) call.genui = genui
      const ask = message.details?.ask
      if (ask && validateAskInteraction(ask).ok) call.ask = ask
    }
  }

  const olderArtifactCalls = []
  for (let i = 0; i < messages.length - MAX_MESSAGES; i++) {
    for (const call of messages[i].toolCalls || []) {
      if (call.genui?.kind === 'artifact-config') olderArtifactCalls.push(call)
    }
  }
  return { sessionId, messages: attachTurnStats(messages.slice(-MAX_MESSAGES)), checkpoint, olderArtifactCalls }
}

export { MAX_MESSAGES }
export { parseAskControl, encodeAskControl, collectAskInteractions, applyAskStatus } from './ask-transcript.js'

/**
 * 给每一轮算「耗时 + 工具调用次数」，挂在该轮**最后一条** assistant 消息上。
 *
 * 一轮的口径：一条 user 消息 + 其后连续的 assistant 消息（与前端 toTurns() 的分组规则
 * 一致，也与"先说我查一下、调工具、再说结论"是**一条**回复这个事实一致）。
 *
 * ── 为什么这个函数必须是唯一的算法 ────────────────────────────────────
 *
 * 这两个数字要在两个地方出现：刚跑完的那一轮（走 SSE 的 final 帧）和刷新之后的历史
 * （走这里）。两边各算各的，就会出现"刚发完显示 12.3 秒、一刷新变成 11.8 秒"——
 * 用户会当成 bug 报上来，而且没法解释。
 *
 * 所以服务端跑完一轮之后**也调 parseTranscript** 拿这两个数（见 run-turn.js），
 * 而不是用它自己手里的 `Date.now() - startedAt`。后者包含了拿沙盒租约、铺技能的
 * 时间，跟这里从消息时间戳算出来的必然对不上。同一个函数、同一份数据，
 * 才是"两边一定相等"的唯一保证。
 *
 * 时间戳缺失（老会话、被截断过的历史）时给 null，界面上就不显示 —— 不要拿 0 冒充。
 */
export function attachTurnStats(messages) {
  let turnStart = 0 // 本轮 user 消息的时间
  let toolCalls = 0
  let lastAssistant = null

  const flush = () => {
    if (!lastAssistant) return
    const duration = turnStart > 0 && lastAssistant.timestamp > 0 ? lastAssistant.timestamp - turnStart : -1
    lastAssistant.turnStats = {
      // 负数说明时钟不对（多副本机器之间有偏差）—— 宁可不显示，也别显示一个负的耗时
      durationMs: duration >= 0 ? duration : null,
      toolCalls,
    }
    lastAssistant = null
  }

  for (const message of messages) {
    if (message.role === 'user') {
      flush() // 上一轮到此为止
      turnStart = message.timestamp || 0
      toolCalls = 0
      continue
    }
    if (message.role !== 'assistant') continue
    toolCalls += (message.toolCalls || []).length
    lastAssistant = message
  }
  flush()

  return messages
}

/** 标题最多显示多少字 */
const TITLE_MAX = 24

/**
 * 从一句话里取一个会话标题。
 * 只做压缩空白 + 截断：任何"聪明"的摘要都要再调一次模型，不值当。
 */
export function deriveTitle(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  return flat.length <= TITLE_MAX ? flat : `${flat.slice(0, TITLE_MAX)}…`
}
