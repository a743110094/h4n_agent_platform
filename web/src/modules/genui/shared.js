/**
 * GenUI 共享目录的唯一引用点：repo 根 `shared/genui/`（后端同源定义）。
 *
 * 这里只转发**轻量**的 fields.js（纯校验/常量，不依赖 @json-render / zod），
 * 所以聊天主路径（chat.js / sessions.js / GenUICard）可以静态 import 它，
 * 不会把渲染库带进首屏包。catalog.js（依赖 @json-render + zod）只能在
 * GenUIRenderer 的动态 chunk 里 import。
 */
export {
  GENUI_SCHEMA_VERSION,
  GENUI_STATUSES,
  GENUI_KINDS,
  FIELD_TYPES,
  LIMITS,
  validateField,
  validateFields,
  validateInteraction,
  initialValues,
  validateValues,
  sanitizeValuesForDisplay,
} from '../../../../shared/genui/fields.js'
