/**
 * GenUI 共享 Catalog（前后端同源，唯一一份）。
 *
 * 位置：repo 根 `shared/genui/`。后端 `src/` 与前端 `web/src/` 都直接 import 这一份：
 *   import { genuiCatalog, deriveSpec } from '../../shared/genui/catalog.js'
 *   import { validateValues } from '../../shared/genui/fields.js'
 * 前端 vite 侧如需别名，可配 `@genui -> ../shared/genui`（本文件自身只依赖裸包名，
 * 不依赖别名，相对路径即可）。
 *
 * 边界：模型**不直接写 json-render Spec**。render_ui 只收 fields[]（安全子集），
 * 这里用 `deriveSpec()` 确定性地把 fields[] 翻译成 Spec，再用 `genuiCatalog.validate()`
 * 校验。所以白名单 Catalog 是唯一渲染边界，模型碰不到 Catalog 之外的东西。
 */
import { defineCatalog } from '@json-render/core'
import { schema } from '@json-render/vue/schema'
import { z } from 'zod'

import {
  GENUI_SCHEMA_VERSION, GENUI_KINDS, LIMITS, FIELD_TYPES,
  initialValues, validateField, validateFields,
} from './fields.js'

/** 16 个前端组件（见 docs/genui/frontend-p0.md §5）。这里只声明 props 契约。 */
export const GENUI_COMPONENTS = [
  'GenFieldset', 'GenInput', 'GenTextarea', 'GenNumber', 'GenDate', 'GenSwitch',
  'GenRadioGroup', 'GenSelect', 'GenCheckboxGroup', 'GenTagInput', 'GenSlider',
  'GenFileArtifactPicker', 'GenButtonGroup', 'GenHint', 'GenFieldError', 'GenReadOnlySummary',
]

/** 允许的 action：提交与取消。除此之外的 action 一律不注册、模型也声明不了 */
export const GENUI_ACTIONS = ['submit', 'cancel']

const optionSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean()]),
  label: z.string(),
})

const baseFieldProps = {
  name: z.string(),
  label: z.string(),
  required: z.boolean(),
  description: z.string().nullable(),
  error: z.string().nullable(),
}

/**
 * 每个组件的 props 契约。**这是前后端共同的字段名来源**（前端注册同名组件、按这些 props 渲染）。
 * 可选 prop 用 `.nullable()` 表示"可以不给"，与 json-render 的惯例一致。
 */
export const genuiCatalog = defineCatalog(schema, {
  components: {
    GenFieldset: {
      props: z.object({
        title: z.string(),
        description: z.string().nullable(),
      }),
      description: '表单分组容器（一个 fieldset + legend）。children 为字段与按钮组。',
    },
    GenInput: {
      props: z.object({
        ...baseFieldProps,
        value: z.string(),
        minLength: z.number().nullable(),
        maxLength: z.number().nullable(),
        pattern: z.string().nullable(),
      }),
      description: '单行文本输入（type=string）。value 绑定到 state.values.<name>。',
    },
    GenTextarea: {
      props: z.object({
        ...baseFieldProps,
        value: z.string(),
        minLength: z.number().nullable(),
        maxLength: z.number().nullable(),
      }),
      description: '多行文本输入（type=textarea）。',
    },
    GenNumber: {
      props: z.object({
        ...baseFieldProps,
        value: z.number().nullable(),
        min: z.number().nullable(),
        max: z.number().nullable(),
        integer: z.boolean().nullable(),
      }),
      description: '数字输入（type=number|integer）。',
    },
    GenDate: {
      props: z.object({
        ...baseFieldProps,
        value: z.string(),
      }),
      description: '日期输入（type=date，值 YYYY-MM-DD）。',
    },
    GenSwitch: {
      props: z.object({
        ...baseFieldProps,
        value: z.boolean(),
      }),
      description: '开关（type=boolean）。',
    },
    GenRadioGroup: {
      props: z.object({
        ...baseFieldProps,
        value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
        options: z.array(optionSchema),
      }),
      description: '单选按钮组（type=enum，选项少）。',
    },
    GenSelect: {
      props: z.object({
        ...baseFieldProps,
        value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
        options: z.array(optionSchema),
      }),
      description: '下拉选择（type=enum，选项多）。',
    },
    GenCheckboxGroup: {
      props: z.object({
        ...baseFieldProps,
        value: z.array(z.string()),
        options: z.array(optionSchema),
      }),
      description: '多选复选框组（type=string[] 且带 enum）。',
    },
    GenTagInput: {
      props: z.object({
        ...baseFieldProps,
        value: z.array(z.string()),
        maxItems: z.number().nullable(),
      }),
      description: '标签输入（type=string[] 无 enum）。',
    },
    GenSlider: {
      props: z.object({
        ...baseFieldProps,
        value: z.number().nullable(),
        min: z.number(),
        max: z.number(),
        integer: z.boolean().nullable(),
      }),
      description: '滑块（number 且同时有 min/max 的展示变体）。',
    },
    GenFileArtifactPicker: {
      props: z.object({
        ...baseFieldProps,
        value: z.string(),
        options: z.array(optionSchema),
      }),
      description: '只读候选选择（artifact-config 的 entry 候选，由 fields[].enum 提供）。',
    },
    GenButtonGroup: {
      props: z.object({
        submitLabel: z.string().nullable(),
        cancelLabel: z.string().nullable(),
        status: z.string().nullable(),
      }),
      description: '提交 / 取消按钮组。on.submit -> action submit，on.cancel -> action cancel。',
    },
    GenHint: {
      props: z.object({ text: z.string() }),
      description: '说明文字。',
    },
    GenFieldError: {
      props: z.object({ message: z.string() }),
      description: '字段级错误提示。',
    },
    GenReadOnlySummary: {
      props: z.object({
        title: z.string(),
        status: z.string(),
        items: z.array(z.object({ label: z.string(), value: z.string() })),
      }),
      description: '已提交 / 已取消 / 历史重放态的只读摘要卡片。',
    },
  },
  actions: {
    submit: {
      params: z.object({
        interactionId: z.string(),
        values: z.record(z.string(), z.unknown()),
      }),
      description: '提交本表单。前端把当前 values 与 interactionId 交给 /v1/chat/stream 的 genuiAnswer。',
    },
    cancel: {
      params: z.object({ interactionId: z.string() }),
      description: '取消本表单。前端提交 { interactionId, cancelled: true }。',
    },
  },
})

/** 字段定义 → 单个渲染元素的 { type, props }（纯函数，确定性） */
function elementForField(field, kind) {
  const common = {
    name: field.name,
    label: field.label,
    required: Boolean(field.required),
    description: field.description ?? null,
    error: null,
  }
  const valuePath = { $bindState: `/values/${field.name}` }
  const options = Array.isArray(field.enum)
    ? field.enum.map((item) => ({ value: item, label: String(item) }))
    : null
  const maxLen = (key) => field[key] ?? null

  if (field.type === 'enum') {
    const type = kind === 'artifact-config' && field.name === 'entry' && options.every(option => typeof option.value === 'string') ? 'GenFileArtifactPicker' : (options.length <= 5 ? 'GenRadioGroup' : 'GenSelect')
    return { type, props: { ...common, value: valuePath, options } }
  }
  if (field.type === 'string[]') {
    if (options) return { type: 'GenCheckboxGroup', props: { ...common, value: valuePath, options } }
    return { type: 'GenTagInput', props: { ...common, value: valuePath, maxItems: field.maxItems ?? null } }
  }
  if (field.type === 'number' || field.type === 'integer') {
    const hasRange = typeof field.min === 'number' && typeof field.max === 'number'
    if (hasRange) {
      return { type: 'GenSlider', props: { ...common, value: valuePath, min: field.min, max: field.max, integer: field.type === 'integer' } }
    }
    return {
      type: 'GenNumber',
      props: { ...common, value: valuePath, min: field.min ?? null, max: field.max ?? null, integer: field.type === 'integer' },
    }
  }
  if (field.type === 'boolean') return { type: 'GenSwitch', props: { ...common, value: valuePath } }
  if (field.type === 'date') return { type: 'GenDate', props: { ...common, value: valuePath } }
  if (field.type === 'textarea') {
    return { type: 'GenTextarea', props: { ...common, value: valuePath, minLength: maxLen('minLength'), maxLength: maxLen('maxLength') } }
  }
  return {
    type: 'GenInput',
    props: {
      ...common, value: valuePath,
      minLength: maxLen('minLength'), maxLength: maxLen('maxLength'), pattern: field.pattern ?? null,
    },
  }
}

/**
 * fields[] → json-render Spec（确定性）。
 *
 * state：{ interactionId, values: <initialValues>, errors: {} }。
 * 所有字段的 value 都写成 `$bindState: /values/<name>`，前端据此做双向绑定并把 values
 * 原样提交；按钮组绑定 action submit / cancel，params 只带 interactionId 与 $state 的 values。
 *
 * @param {{interactionId: string, kind: string, title: string, fields: Array, submitLabel?: string, cancelLabel?: string, description?: string}} interaction
 * @returns {object} Spec
 */
export function deriveSpec(interaction) {
  const elements = {}
  const childIds = []
  const fields = interaction.fields || []

  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i]
    const id = `field_${i}`
    const { type, props } = elementForField(field, interaction.kind)
    elements[id] = { type, props, children: [] }
    childIds.push(id)
  }

  const actionsId = 'actions'
  elements[actionsId] = {
    type: 'GenButtonGroup',
    props: {
      submitLabel: interaction.submitLabel ?? null,
      cancelLabel: interaction.cancelLabel ?? null,
      status: null,
    },
    children: [],
    on: {
      submit: {
        action: 'submit',
        params: { interactionId: { $state: '/interactionId' }, values: { $state: '/values' } },
      },
      cancel: {
        action: 'cancel',
        params: { interactionId: { $state: '/interactionId' } },
      },
    },
  }
  childIds.push(actionsId)

  elements.root = {
    type: 'GenFieldset',
    props: {
      title: interaction.title,
      description: interaction.description ?? null,
    },
    children: childIds,
  }

  return {
    root: 'root',
    state: {
      interactionId: interaction.interactionId,
      values: initialValues(fields),
      errors: {},
    },
    elements,
  }
}

/**
 * 构建并校验一张完整的 genui 载荷：fields[] 校验 + Spec 派生 + Catalog 校验。
 * 失败时返回结构化错误（模型/调用方据此修正）。
 *
 * @returns {{ok: boolean, genui?: object, errors?: Array<{path: string, message: string}>}}
 */
export function buildInteraction({ interactionId, kind, title, description, fields, submitLabel, cancelLabel, schemaVersion = GENUI_SCHEMA_VERSION }) {
  const errors = []
  if (schemaVersion !== GENUI_SCHEMA_VERSION) errors.push({ path: 'schemaVersion', message: `不支持的 schemaVersion：${schemaVersion}` })
  if (typeof interactionId !== 'string' || !interactionId) errors.push({ path: 'interactionId', message: 'interactionId 必填' })
  if (!GENUI_KINDS.includes(kind)) errors.push({ path: 'kind', message: `kind 必须是 ${GENUI_KINDS.join(' | ')} 之一` })
  if (typeof title !== 'string' || !title.trim()) errors.push({ path: 'title', message: 'title 必填且非空' })
  else if (title.length > LIMITS.titleMax) errors.push({ path: 'title', message: `title 不能超过 ${LIMITS.titleMax} 字符` })
  if (description !== undefined) {
    if (typeof description !== 'string') errors.push({ path: 'description', message: 'description 必须是字符串' })
    else if (description.length > LIMITS.descriptionMax) errors.push({ path: 'description', message: `description 不能超过 ${LIMITS.descriptionMax} 字符` })
  }
  for (const [key, value] of [['submitLabel', submitLabel], ['cancelLabel', cancelLabel]]) {
    if (value !== undefined && (typeof value !== 'string' || value.length > LIMITS.submitLabelMax)) {
      errors.push({ path: key, message: `${key} 必须是不超过 ${LIMITS.submitLabelMax} 字符的字符串` })
    }
  }
  errors.push(...validateFields(fields).errors)
  if (errors.length) return { ok: false, errors }

  const genui = {
    schemaVersion: GENUI_SCHEMA_VERSION,
    interactionId,
    kind,
    title: title.trim(),
    ...(description ? { description } : {}),
    fields,
    ...(submitLabel !== undefined ? { submitLabel } : {}),
    ...(cancelLabel !== undefined ? { cancelLabel } : {}),
  }
  const spec = deriveSpec(genui)
  const result = genuiCatalog.validate(spec)
  if (!result.success) {
    return {
      ok: false,
      errors: [{ path: 'spec', message: `派生 Spec 未通过 Catalog 校验：${String(result.error?.message || result.error).slice(0, 300)}` }],
    }
  }
  genui.spec = spec
  return { ok: true, genui }
}

/** Catalog 的 JSON Schema（给前端/工具声明/文档用） */
export function genuiCatalogJsonSchema(options = {}) {
  return genuiCatalog.jsonSchema(options)
}

export { GENUI_SCHEMA_VERSION, GENUI_KINDS, FIELD_TYPES, LIMITS, validateField, validateFields }
