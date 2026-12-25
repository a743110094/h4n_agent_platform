/**
 * 主动提问（ask_user_question）的载荷与答案协议：常量 + 纯校验函数。**前后端共用**。
 *
 * 规矩与 shared/genui/fields.js 一致：不依赖任何运行时（不碰 fs / vue / zod），
 * node 与浏览器都能直接 import。单一真源就是这一份 —— 前端渲染要用的题目、
 * 后端校验要用的题目、模型给的题目，是同一个东西。
 *
 * 与 GenUI 表单的区别（别混用）：
 *   render_ui    表单卡片，落在消息流里，收集**任意字段**（文本/数字/日期…）
 *   ask_user_question  选项式提问，贴在输入框上方，让用户在**几个选项**里挑
 */

import { isSensitiveName } from '../genui/fields.js'

/** 载荷版本。改协议形状时 +1，前端遇到不认识的版本直接降级成文字 */
export const ASK_SCHEMA_VERSION = 1

/** 交互生命周期状态。只有 pending 可交互；其余一律只读 */
export const ASK_STATUSES = ['pending', 'submitted', 'cancelled', 'invalidated']

export const ASK_LIMITS = {
  questionsMax: 4,     // 一轮最多问几题
  optionsMin: 2,       // 每题最少几个选项（低于 2 题不如直接问）
  optionsMax: 5,       // 选项太多用户会挑花眼
  headerMax: 12,       // 小标题（分类词），不是完整问题
  questionMax: 200,    // 题干
  labelMax: 40,        // 选项文案
  descriptionMax: 200, // 选项说明
  otherMax: 200,       // 「其他（自行填写）」的自由文本
}

/** 题目 id：小写字母开头，字母数字下划线，≤32。同时是答案 JSON 的键 */
export const QUESTION_ID_RE = /^[a-z][a-z0-9_]{0,31}$/

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 校验模型给的载荷（questions 数组）。
 *
 * @returns {{ok: boolean, questions?: Array, errors: Array<{path: string, message: string}>}}
 */
export function validateAskPayload(payload) {
  const errors = []
  const questions = payload?.questions

  if (!Array.isArray(questions) || !questions.length) {
    return { ok: false, errors: [{ path: 'questions', message: 'questions 必须是非空数组' }] }
  }
  if (questions.length > ASK_LIMITS.questionsMax) {
    return { ok: false, errors: [{ path: 'questions', message: `一次最多问 ${ASK_LIMITS.questionsMax} 题` }] }
  }

  const seenIds = new Set()
  const out = []

  questions.forEach((raw, index) => {
    const at = `questions[${index}]`
    if (!isPlainObject(raw)) {
      errors.push({ path: at, message: '题目必须是对象' })
      return
    }

    const id = String(raw.id || '').trim()
    if (!id) errors.push({ path: `${at}.id`, message: 'id 必填' })
    else if (!QUESTION_ID_RE.test(id)) errors.push({ path: `${at}.id`, message: 'id 必须是小写字母开头的字母数字下划线，≤32 字符' })
    else if (isSensitiveName(id)) errors.push({ path: `${at}.id`, message: 'id 不能包含凭据类词（密码/令牌/密钥等）' })
    else if (seenIds.has(id)) errors.push({ path: `${at}.id`, message: `题目 id 重复：${id}` })
    else seenIds.add(id)

    const header = String(raw.header || '').trim()
    if (!header) errors.push({ path: `${at}.header`, message: 'header 必填（≤12 字的分类词，如「认证方式」）' })
    else if (header.length > ASK_LIMITS.headerMax) errors.push({ path: `${at}.header`, message: `header 不能超过 ${ASK_LIMITS.headerMax} 字符` })

    const question = String(raw.question || '').trim()
    if (!question) errors.push({ path: `${at}.question`, message: 'question 必填' })
    else if (question.length > ASK_LIMITS.questionMax) errors.push({ path: `${at}.question`, message: `question 不能超过 ${ASK_LIMITS.questionMax} 字符` })

    const options = raw.options
    if (!Array.isArray(options) || options.length < ASK_LIMITS.optionsMin) {
      errors.push({ path: `${at}.options`, message: `options 至少 ${ASK_LIMITS.optionsMin} 个` })
    } else if (options.length > ASK_LIMITS.optionsMax) {
      errors.push({ path: `${at}.options`, message: `options 最多 ${ASK_LIMITS.optionsMax} 个` })
    } else {
      const labels = new Set()
      options.forEach((option, oi) => {
        const oat = `${at}.options[${oi}]`
        if (!isPlainObject(option)) {
          errors.push({ path: oat, message: '选项必须是对象' })
          return
        }
        const label = String(option.label || '').trim()
        if (!label) errors.push({ path: `${oat}.label`, message: 'label 必填' })
        else if (label.length > ASK_LIMITS.labelMax) errors.push({ path: `${oat}.label`, message: `label 不能超过 ${ASK_LIMITS.labelMax} 字符` })
        else if (isSensitiveName(label)) errors.push({ path: `${oat}.label`, message: '选项不能涉及凭据（密码/令牌/密钥等）' })
        else if (labels.has(label)) errors.push({ path: `${oat}.label`, message: `选项重复：${label}` })
        else labels.add(label)

        const description = option.description === undefined || option.description === null ? '' : String(option.description)
        if (description.length > ASK_LIMITS.descriptionMax) {
          errors.push({ path: `${oat}.description`, message: `description 不能超过 ${ASK_LIMITS.descriptionMax} 字符` })
        }
      })
    }

    if (raw.multiSelect !== undefined && typeof raw.multiSelect !== 'boolean') {
      errors.push({ path: `${at}.multiSelect`, message: 'multiSelect 必须是布尔值' })
    }

    out.push({
      id,
      header,
      question,
      options: (Array.isArray(options) ? options : []).map((option) => ({
        label: String(option?.label || '').trim(),
        description: option?.description === undefined || option?.description === null ? '' : String(option.description),
      })),
      multiSelect: raw.multiSelect === true,
    })
  })

  if (errors.length) return { ok: false, errors }
  return { ok: true, questions: out, errors: [] }
}

/**
 * 校验完整的提问交互对象（信封 + 题目）。
 *
 * 与 validateAskPayload 的分工：后者只校验 questions（模型的入参就只有
 * questions，信封是工具自己拼的）；而 SSE 帧、transcript 的 toolResult
 * details、历史 overlay 里出现的都是**完整交互对象**，走这一个——信封
 * （版本 / interactionId / 生命周期状态）不合契约同样整体丢弃，绝不让
 * 半张提问条落到客户端。
 *
 * @returns {{ok: boolean, questions?: Array, errors: Array<{path: string, message: string}>}}
 */
export function validateAskInteraction(payload) {
  const errors = []
  if (!isPlainObject(payload)) {
    return { ok: false, errors: [{ path: 'payload', message: '提问载荷必须是对象' }] }
  }
  if (payload.schemaVersion !== ASK_SCHEMA_VERSION) {
    errors.push({ path: 'schemaVersion', message: `不支持的提问版本（schemaVersion=${String(payload.schemaVersion)}）` })
  }
  if (typeof payload.interactionId !== 'string' || !payload.interactionId) {
    errors.push({ path: 'interactionId', message: '提问缺少 interactionId' })
  }
  if (!ASK_STATUSES.includes(payload.status)) {
    errors.push({
      path: 'status',
      message: payload.status === undefined || payload.status === null || payload.status === ''
        ? '提问缺少生命周期状态（status）'
        : `未知的提问状态（status=${String(payload.status)}），已按失效处理`,
    })
  }
  const checked = validateAskPayload(payload)
  if (!checked.ok) errors.push(...checked.errors)
  if (errors.length) return { ok: false, errors }
  return { ok: true, questions: checked.questions, errors: [] }
}

/**
 * 校验答案。
 *
 * 答案形状：`{ [题目id]: { selected: ["选项文案"], other: "其他（自行填写）" } }`
 *   - selected 用**选项文案**（不是下标）：文案可能被模型改过，下标不可靠
 *   - 每题必须有 selected 或 other 之一（否则用户其实没回答）
 *   - 单选题 selected 最多 1 个；多选题至少 1 个
 *
 * @returns {{ok: boolean, answers?: object, fieldErrors: Record<string, string>}}
 */
export function validateAskAnswers(questions = [], answers) {
  const fieldErrors = {}
  if (!isPlainObject(answers)) {
    return { ok: false, answers: {}, fieldErrors: { _: 'answers 必须是对象' } }
  }

  const known = new Map((questions || []).map((question) => [question.id, question]))
  for (const key of Object.keys(answers)) {
    if (!known.has(key)) fieldErrors[key] = '题目不存在'
  }

  const out = {}
  for (const question of questions || []) {
    const entry = answers[question.id]
    if (!isPlainObject(entry)) {
      fieldErrors[question.id] = '未回答'
      continue
    }
    // 类型不符显式拒绝，不静默归一化成空值——否则 { selected: "A", other: "B" }
    // 会被当成「只填了其他」放过去，互斥兜底就形同虚设
    if (entry.selected !== undefined && !Array.isArray(entry.selected)) {
      fieldErrors[question.id] = 'selected 必须是数组'
      continue
    }
    if (entry.other !== undefined && entry.other !== null && typeof entry.other !== 'string') {
      fieldErrors[question.id] = 'other 必须是字符串'
      continue
    }
    const selected = entry.selected || []
    const other = entry.other === undefined || entry.other === null ? '' : entry.other

    if (selected.some((item) => typeof item !== 'string')) {
      fieldErrors[question.id] = '选项格式不对'
      continue
    }
    const labels = new Set((question.options || []).map((option) => option.label))
    const unknown = selected.filter((item) => !labels.has(item))
    if (unknown.length) {
      fieldErrors[question.id] = `选项不在题目范围内：${unknown.join('、')}`
      continue
    }
    // 「其他」与选项互斥：两者同时出现模型不知道该听谁的（客户端渲染也按互斥保证，
    // 这里是兜底——拒绝整个提交而不是悄悄丢一边）
    if (selected.length && other.trim()) {
      fieldErrors[question.id] = '「其他」与选项互斥，只能填一种'
      continue
    }
    if (question.multiSelect) {
      if (!selected.length && !other.trim()) fieldErrors[question.id] = '请至少选择一项，或填写「其他」'
    } else if (selected.length > 1) {
      fieldErrors[question.id] = '单选题只能选一项'
      continue
    }
    if (other.length > ASK_LIMITS.otherMax) {
      fieldErrors[question.id] = `其他内容不能超过 ${ASK_LIMITS.otherMax} 字符`
      continue
    }
    if (!selected.length && !other.trim()) {
      fieldErrors[question.id] = '请选择一个选项，或填写「其他」'
      continue
    }
    out[question.id] = { selected: [...selected], other }
  }

  if (Object.keys(fieldErrors).length) return { ok: false, answers: out, fieldErrors }
  return { ok: true, answers: out, fieldErrors: {} }
}

/** 历史回放里的展示值：超长截断（只影响展示，库里留原值） */
export function sanitizeAnswersForDisplay(questions = [], answers) {
  const out = {}
  const max = ASK_LIMITS.otherMax
  for (const question of questions || []) {
    const entry = answers?.[question.id]
    if (!entry) continue
    const selected = Array.isArray(entry.selected) ? entry.selected : []
    const other = String(entry.other || '')
    out[question.id] = {
      selected: selected.map((item) => (item.length > max ? `${item.slice(0, max - 1)}…` : item)),
      other: other.length > max ? `${other.slice(0, max - 1)}…` : other,
    }
  }
  return out
}
