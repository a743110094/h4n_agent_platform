/**
 * 提问共享目录的唯一引用点：repo 根 `shared/ask/`（后端同源定义）。
 *
 * 与 GenUI 的 shared.js 同样的规矩：只转发**纯校验/常量**，
 * 不碰 @json-render / zod，所以聊天主路径可以静态 import。
 */
export {
  ASK_SCHEMA_VERSION,
  ASK_STATUSES,
  ASK_LIMITS,
  QUESTION_ID_RE,
  validateAskPayload,
  validateAskInteraction,
  validateAskAnswers,
  sanitizeAnswersForDisplay,
} from '../../../../shared/ask/questions.js'
