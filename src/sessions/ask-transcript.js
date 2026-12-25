/**
 * 主动提问（ask_user_question）的 transcript 侧协议。
 *
 * 为什么要单独一个文件：提问的答案协议与 GenUI 表单的**形状不同、生命周期不同**，
 * 混在 transcript.js 里会让"控制项"这一层出现两套判别逻辑。分开写，
 * 两边各自只有一种形状可认。
 *
 * 编码规则与 GenUI 一致：**整条用户消息就是一段 JSON**，解析失败就当普通文本。
 *   {"askAnswer":{"interactionId":"aq_x","answers":{"<题目id>":{"selected":["选项文案"],"other":""}}}}
 *   {"askAnswer":{"interactionId":"aq_x","cancelled":true}}
 */
import { validateAskPayload, sanitizeAnswersForDisplay, ASK_STATUSES } from '../../shared/ask/questions.js'

/**
 * @returns {{answer: object, summary: string} | null}
 */
export function parseAskControl(text) {
  const raw = String(text || '').trim()
  if (!raw.startsWith('{') || !raw.includes('askAnswer')) return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (Object.keys(parsed).length !== 1) return null
  const answer = parsed.askAnswer
  if (!answer || typeof answer !== 'object' || typeof answer.interactionId !== 'string' || !answer.interactionId) return null
  if (answer.cancelled === true) {
    if (Object.keys(answer).some((key) => key !== 'interactionId' && key !== 'cancelled')) return null
    return { answer: { interactionId: answer.interactionId, cancelled: true }, summary: `已跳过提问（${answer.interactionId}）` }
  }
  if (!answer.answers || typeof answer.answers !== 'object' || Array.isArray(answer.answers)) return null
  if (Object.keys(answer).some((key) => key !== 'interactionId' && key !== 'answers')) return null
  return {
    answer: { interactionId: answer.interactionId, answers: answer.answers },
    summary: `已回答提问（${answer.interactionId}）`,
  }
}

/** 把回答控制项编码成用户消息文本（写入 transcript 的唯一入口） */
export function encodeAskControl(answer) {
  const payload = answer.cancelled === true
    ? { interactionId: answer.interactionId, cancelled: true }
    : { interactionId: answer.interactionId, answers: answer.answers }
  return JSON.stringify({ askAnswer: payload })
}

/** 历史里出现过的全部提问（按出现顺序，同一 interactionId 只留第一张） */
export function collectAskInteractions(messages = []) {
  const out = []
  const seen = new Set()
  for (const message of messages) {
    for (const call of message.toolCalls || []) {
      if (!call?.ask?.interactionId || seen.has(call.ask.interactionId)) continue
      seen.add(call.ask.interactionId)
      out.push(call.ask)
    }
  }
  return out
}

/**
 * 给历史里的提问挂上生命周期状态。
 *
 * 与 GenUI 那份同一套语义：只有明确 pending 才可交互；持久化记录优先于
 * transcript 里的控制项（记录被清理但消息还在时仍能显示已回答/已跳过）。
 */
export function applyAskStatus(messages = [], recordsById = new Map()) {
  const askById = new Map()
  const answers = new Map()
  for (const message of messages) {
    for (const call of message.toolCalls || []) {
      if (call?.ask?.interactionId) askById.set(call.ask.interactionId, call.ask)
    }
    const id = message.askAnswer?.interactionId
    if (!id) continue
    if (!recordsById.has(id)) answers.set(id, message.askAnswer)
  }
  for (const [id, ask] of askById) {
    const record = recordsById.get(id)
    const answer = answers.get(id)
    let status = record?.status === 'pending' ? 'pending' : 'invalidated'
    let values
    if (record && !ASK_STATUSES.includes(record.status)) {
      status = 'invalidated'
    } else if (record?.status === 'submitted') { status = 'submitted'; values = record.values }
    else if (record?.status === 'cancelled') status = 'cancelled'
    else if (record?.status === 'invalidated') status = 'invalidated'
    else if (answer?.cancelled === true) status = 'cancelled'
    else if (answer?.answers) { status = 'submitted'; values = answer.answers }
    ask.status = status
    if (record?.reservedUntil) ask.unconfirmed = true
    if (status === 'submitted' && values) ask.submittedAnswers = sanitizeAnswersForDisplay(ask.questions || [], values)
    if (status === 'cancelled') ask.cancelled = true
  }
  return messages
}

export { validateAskPayload }
