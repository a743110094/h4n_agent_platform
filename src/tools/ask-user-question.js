/**
 * ask_user_question —— Agent 主动向用户提问（选项式），问题贴在输入框上方。
 *
 * 与 render_ui 的分工（别混用）：
 *   render_ui         结构化**表单**，落在消息流里，收集任意字段（文本/数字/日期…）
 *   ask_user_question **选择题**，贴在输入框上方，让用户在几个选项里挑一个
 *
 * 为什么要有第二个工具：表单卡片对「给我一份配置」很合适，但对「你选 A 还是 B」
 * 太重 —— 用户要面对一整张卡、五个输入框，答一句「用方案二」反而更自然。
 * 行业里的做法（Codex / Claude Code 的 AskUserQuestion）也是独立的提问通道。
 *
 * 结果：content 只放一小段 JSON（模型下一步要读的摘要），完整提问载荷放 details
 * （pi 落盘 JSONL；events.js 从 details 发 ask SSE 帧，不走被截断的 preview）。
 */
import { randomUUID } from 'node:crypto'

import { textResult } from './plugin-api.js'
import { ASK_LIMITS, ASK_SCHEMA_VERSION, validateAskPayload } from '../../shared/ask/questions.js'

const QUESTION_ITEM = {
  type: 'object',
  properties: {
    id: { type: 'string', description: `题目 id：小写字母开头、字母数字下划线、≤32，如 topic（必填）` },
    header: { type: 'string', description: `小标题/分类词，≤${ASK_LIMITS.headerMax} 字符，如「输出格式」（必填）` },
    question: { type: 'string', description: `题干：一句自包含的话，≤${ASK_LIMITS.questionMax} 字符（必填）` },
    options: {
      type: 'array',
      description: `选项：${ASK_LIMITS.optionsMin}~${ASK_LIMITS.optionsMax} 个`,
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: `选项文案（必填，≤${ASK_LIMITS.labelMax} 字符）` },
          description: { type: 'string', description: `选项说明（可选，≤${ASK_LIMITS.descriptionMax} 字符）` },
        },
        required: ['label'],
      },
    },
    multiSelect: { type: 'boolean', description: '是否允许多选（默认 false）' },
  },
  required: ['id', 'header', 'question', 'options'],
}

const SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      description: `本次要问的问题：${ASK_LIMITS.questionsMax} 题以内`,
      items: QUESTION_ITEM,
    },
  },
  required: ['questions'],
}

const DESCRIPTION = [
  '向用户提出**选项式问题**，问题会贴在输入框上方，用户点选（或自己填「其他」）后回到对话。',
  '',
  '**什么时候用**：',
  '- 有几个明确的候选、用户挑一个就能继续时（选哪种格式、选哪个方案、要不要继续、优先级排哪一项）。',
  '- 需要用户在几个互斥的选项之间**取舍**时。',
  '',
  '**什么时候不用**：',
  '- 需要用户自由输入一段文字、开放信息 —— 直接在正文里问就行。',
  '- 要收集多个字段（文本/数字/日期/附件）—— 用 render_ui 表单，不要用提问。',
  '- 审批、授权、付费这类要走系统权限的判断 —— 不要用提问代替。',
  '- 纯聊天、解释、你已经能从上下文推断出来的 —— 不要问。',
  '',
  '**规则**：',
  `- 一轮最多 ${ASK_LIMITS.questionsMax} 题；每题 ${ASK_LIMITS.optionsMin}~${ASK_LIMITS.optionsMax} 个选项。`,
  '- 题干要**自包含**：用户可能只看到这一条提问，看不到你之前说了什么。',
  '- **不要自己造「其他」选项**：客户端会自动提供「其他（自行填写）」，你再写一个就重复了。',
  '- 选项文案要短且互斥，别把两个意思相近的选项放在一起。',
  '- 禁止问密码、令牌、密钥这类凭据（会被拒绝）。',
  '',
  '**调用后这一轮就结束**：用户回答后，答案会作为新的用户消息回到你这里，按答案继续。不要假设用户已经回答，也不要重复问同一组问题。',
].join('\n')

function fail(code, message, errors = []) {
  return textResult(JSON.stringify({ ok: false, code, error: message, errors }, null, 2), { ok: false, code, error: message, errors })
}

export function registerAskUserQuestionTool(api) {
  const askConfig = api.config?.ask || {}
  const store = askConfig.store

  api.registerTool({
    name: 'ask_user_question',
    label: '主动提问',
    description: DESCRIPTION,
    parameters: SCHEMA,
    async execute(_toolCallId, params) {
      if (!askConfig.enabled || !store) {
        return fail('ask_disabled', '当前部署未启用主动提问，请直接用文字向用户提问')
      }
      const username = api.ctx.username
      const sessionKey = api.ctx.sessionKey
      if (!username || !sessionKey) {
        return fail('internal', '缺少会话上下文，无法创建提问')
      }

      const checked = validateAskPayload(params)
      if (!checked.ok) {
        return fail('invalid_questions', '提问内容未通过校验', checked.errors)
      }

      const interactionId = `aq_${randomUUID().replace(/-/g, '').slice(0, 12)}`
      const ask = {
        schemaVersion: ASK_SCHEMA_VERSION,
        interactionId,
        questions: checked.questions,
        status: 'pending',
      }

      const created = await store.create({
        username,
        sessionKey,
        interaction: { interactionId, kind: 'ask-question', title: checked.questions[0].header, questions: checked.questions },
      })
      if (!created.ok) {
        return fail('internal', '交互 id 冲突，请重试')
      }

      await askConfig.onCreated?.(interactionId)
      // 模型下一步只需知道"提问已展示"，完整载荷在 details（→ ask 帧 / JSONL）
      return textResult(
        JSON.stringify({
          ok: true,
          interactionId,
          questionCount: ask.questions.length,
          note: '提问已展示给用户，等待用户回答。本轮可以正常收尾，不要假设用户已经回答，也不要重复问同一组问题。',
        }),
        { ok: true, ask },
      )
    },
  })
}

export const askUserQuestionPlugin = {
  id: 'ap-ask-user-question',
  register: registerAskUserQuestionTool,
}
