/**
 * GenUI 字段协议：常量 + 纯校验函数。**前后端共用**（web/ 与 src/ 都 import 这一份）。
 *
 * 单一真源是 fields[]（P2 契约）。json-render 的 Spec 是由 fields[] 确定性派生出来的
 * 展示产物（见 spec.js），模型不直接写 Spec —— 这样白名单 Catalog 才是唯一的渲染边界。
 *
 * 这里不依赖任何运行时（不碰 fs / vue / zod），所以 node 与浏览器都能直接 import。
 */

export const GENUI_SCHEMA_VERSION = 1

export const GENUI_KINDS = ['clarification', 'skill-params', 'artifact-config']

/** 交互生命周期状态（历史 overlay）。只有这四种；未知状态一律视为 invalidated */
export const GENUI_STATUSES = ['pending', 'submitted', 'cancelled', 'invalidated']

/**
 * 字段类型。前 7 种来自 P2 契约；`string[]` 是研发经理批准的 additive 扩展
 * （有 enum → 多选；无 enum → 标签输入），其余 7 种形状不变。
 */
export const FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'enum', 'date', 'textarea', 'string[]']

export const LIMITS = {
  titleMax: 200,
  labelMax: 80,
  descriptionMax: 300,
  submitLabelMax: 24,
  fieldsMax: 32,
  enumMax: 50,
  optionsMax: 50,
  stringMax: 4000,
  maxItemsMax: 100,
  /** 历史回放里单个已提交值的展示上限（G7） */
  displayValueMax: 200,
}

/** 字段名：小写字母开头，字母数字下划线，≤64。同时也是 $bindState 路径的一段 */
export const FIELD_NAME_RE = /^[a-z][a-zA-Z0-9_]{0,63}$/

/**
 * 敏感字段名。禁止收集密码/令牌这类凭据 —— 凭据走既有凭据代理，不能经会话文本/SSE 落盘。
 * 宁可错杀（一个叫 `key` 的业务字段改名即可），也不能让凭据进 transcript。
 */
const SENSITIVE_NAME_RE = /(pass(word|wd|phrase)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?id)/i

export function isSensitiveName(name) {
  return SENSITIVE_NAME_RE.test(String(name || ''))
}

/** 日期：YYYY-MM-DD 且是真实存在的日历日 */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isScalar(value) {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean'
}

function scalarMatchesType(value, type) {
  if (type === 'string' || type === 'textarea' || type === 'date') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'integer') return Number.isInteger(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'enum') return isScalar(value)
  if (type === 'string[]') return Array.isArray(value) && value.every((item) => typeof item === 'string')
  return false
}

/** 对单值做约束校验（不含 required / enum 的成员关系）。返回错误文案或 '' */
function checkConstraints(field, value) {
  const type = field.type
  if (type === 'string' || type === 'textarea') {
    if (typeof value !== 'string') return `必须是字符串`
    if (value.length > LIMITS.stringMax) return `长度不能超过 ${LIMITS.stringMax} 字符`
    if (field.minLength !== undefined && value.length < field.minLength) return `长度不能少于 ${field.minLength} 字符`
    if (field.maxLength !== undefined && value.length > field.maxLength) return `长度不能超过 ${field.maxLength} 字符`
    if (field.pattern !== undefined && !new RegExp(field.pattern).test(value)) return `格式不符合要求（${field.pattern}）`
    return ''
  }
  if (type === 'number' || type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '必须是数字'
    if (type === 'integer' && !Number.isInteger(value)) return '必须是整数'
    if (field.min !== undefined && value < field.min) return `不能小于 ${field.min}`
    if (field.max !== undefined && value > field.max) return `不能大于 ${field.max}`
    return ''
  }
  if (type === 'date') {
    return isIsoDate(value) ? '' : '必须是 YYYY-MM-DD 格式的有效日期'
  }
  if (type === 'boolean') {
    return typeof value === 'boolean' ? '' : '必须是布尔值'
  }
  if (type === 'enum') {
    if (!isScalar(value)) return '必须是标量值'
    if (!Array.isArray(field.enum)) return '缺少 enum'
    return field.enum.some((item) => item === value) ? '' : '不在允许的选项内'
  }
  if (type === 'string[]') {
    if (!Array.isArray(value)) return '必须是字符串数组'
    if (value.length > LIMITS.maxItemsMax) return `最多 ${LIMITS.maxItemsMax} 项`
    if (field.maxItems !== undefined && value.length > field.maxItems) return `最多 ${field.maxItems} 项`
    if (!value.every((item) => typeof item === 'string')) return '数组元素必须是字符串'
    if (new Set(value).size !== value.length) return '不能有重复项'
    if (Array.isArray(field.enum) && !value.every((item) => field.enum.includes(item))) return '包含不在允许选项内的值'
    return ''
  }
  return '不支持的字段类型'
}

/**
 * 校验一个字段定义（来自 render_ui 的入参、技能 ui.schema.json 或 artifact-config 模板）。
 * @returns {{ok: boolean, errors: Array<{path: string, message: string}>}}
 */
export function validateField(field, path = 'field') {
  const errors = []
  const fail = (message, at = path) => errors.push({ path: at, message })
  if (!isPlainObject(field)) {
    fail('字段定义必须是对象')
    return { ok: false, errors }
  }
  const name = field.name
  if (typeof name !== 'string' || !FIELD_NAME_RE.test(name)) {
    fail('name 必须匹配 ^[a-z][a-zA-Z0-9_]{0,63}$', `${path}.name`)
  }
  if (field.sensitive === true) fail('sensitive 字段禁止收集（凭据不能经会话或 SSE 传输）', `${path}.sensitive`)
  if (typeof name === 'string' && isSensitiveName(name)) fail(`字段名 ${name} 看起来是凭据/敏感字段，禁止收集`, `${path}.name`)

  if (typeof field.label !== 'string' || !field.label.trim()) fail('label 必填且非空', `${path}.label`)
  else if (field.label.length > LIMITS.labelMax) fail(`label 不能超过 ${LIMITS.labelMax} 字符`, `${path}.label`)

  if (!FIELD_TYPES.includes(field.type)) {
    fail(`type 必须是 ${FIELD_TYPES.join(' | ')} 之一`, `${path}.type`)
  }
  if (typeof field.required !== 'boolean') fail('required 必填且必须是布尔值', `${path}.required`)
  if (field.description !== undefined) {
    if (typeof field.description !== 'string') fail('description 必须是字符串', `${path}.description`)
    else if (field.description.length > LIMITS.descriptionMax) fail(`description 不能超过 ${LIMITS.descriptionMax} 字符`, `${path}.description`)
  }

  // 未知属性直接拒绝：模型只能使用白名单里的字段属性
  const allowedKeys = new Set([
    'name', 'label', 'type', 'required', 'default', 'description', 'enum', 'min', 'max',
    'minLength', 'maxLength', 'pattern', 'sensitive', 'maxItems',
  ])
  for (const key of Object.keys(field)) {
    if (!allowedKeys.has(key)) fail(`不支持的字段属性：${key}`, `${path}.${key}`)
  }

  const typeOk = FIELD_TYPES.includes(field.type)
  if (typeOk) {
    const hasEnum = field.enum !== undefined
    if (hasEnum) {
      if (field.type !== 'enum' && field.type !== 'string[]') {
        fail('enum 只能用于 enum 或 string[] 类型', `${path}.enum`)
      } else if (!Array.isArray(field.enum) || field.enum.length === 0) {
        fail('enum 必须是非空数组', `${path}.enum`)
      } else if (field.enum.length > LIMITS.enumMax) {
        fail(`enum 最多 ${LIMITS.enumMax} 项`, `${path}.enum`)
      } else {
        const seen = new Set()
        for (let i = 0; i < field.enum.length; i += 1) {
          const item = field.enum[i]
          const itemOk = field.type === 'string[]' ? typeof item === 'string' : isScalar(item)
          if (!itemOk) {
            fail('enum 的元素必须是标量' + (field.type === 'string[]' ? '字符串' : ''), `${path}.enum[${i}]`)
            break
          }
          const key = `${typeof item}:${String(item)}`
          if (seen.has(key)) {
            fail('enum 不能有重复项', `${path}.enum[${i}]`)
            break
          }
          seen.add(key)
        }
      }
    } else if (field.type === 'enum') {
      fail('enum 类型的字段必须有 enum', `${path}.enum`)
    }

    if (field.min !== undefined || field.max !== undefined) {
      if (field.type !== 'number' && field.type !== 'integer') {
        fail('min/max 只能用于 number / integer', `${path}.min`)
      } else {
        if (field.min !== undefined && (typeof field.min !== 'number' || !Number.isFinite(field.min))) fail('min 必须是数字', `${path}.min`)
        if (field.max !== undefined && (typeof field.max !== 'number' || !Number.isFinite(field.max))) fail('max 必须是数字', `${path}.max`)
        if (typeof field.min === 'number' && typeof field.max === 'number' && field.min > field.max) {
          fail('min 不能大于 max', `${path}.min`)
        }
      }
    }

    if (field.minLength !== undefined || field.maxLength !== undefined) {
      if (field.type !== 'string' && field.type !== 'textarea') {
        fail('minLength/maxLength 只能用于 string / textarea', `${path}.minLength`)
      } else {
        for (const key of ['minLength', 'maxLength']) {
          const v = field[key]
          if (v !== undefined && (!Number.isInteger(v) || v < 0)) fail(`${key} 必须是非负整数`, `${path}.${key}`)
        }
        if (Number.isInteger(field.minLength) && Number.isInteger(field.maxLength) && field.minLength > field.maxLength) {
          fail('minLength 不能大于 maxLength', `${path}.minLength`)
        }
      }
    }

    if (field.pattern !== undefined) {
      if (field.type !== 'string' && field.type !== 'textarea') {
        fail('pattern 只能用于 string / textarea', `${path}.pattern`)
      } else if (typeof field.pattern !== 'string' || !field.pattern) {
        fail('pattern 必须是非空字符串', `${path}.pattern`)
      } else {
        try {
          new RegExp(field.pattern)
        } catch {
          fail('pattern 不是合法的正则表达式', `${path}.pattern`)
        }
      }
    }

    if (field.maxItems !== undefined) {
      if (field.type !== 'string[]') fail('maxItems 只能用于 string[]', `${path}.maxItems`)
      else if (!Number.isInteger(field.maxItems) || field.maxItems < 1 || field.maxItems > LIMITS.maxItemsMax) {
        fail(`maxItems 必须是 1..${LIMITS.maxItemsMax} 的整数`, `${path}.maxItems`)
      }
    }

    if (field.default !== undefined) {
      const problem = checkConstraints(field, field.default)
      if (problem) fail(`default 不符合字段约束：${problem}`, `${path}.default`)
    }
  }

  return { ok: errors.length === 0, errors }
}

/**
 * 校验一整张表单（fields[]）。字段级错误带 path（`fields[2].name`），模型据此自我修正。
 * @returns {{ok: boolean, errors: Array<{path: string, message: string}>}}
 */
export function validateFields(fields) {
  const errors = []
  if (!Array.isArray(fields) || fields.length === 0) {
    return { ok: false, errors: [{ path: 'fields', message: 'fields 必须是非空数组' }] }
  }
  if (fields.length > LIMITS.fieldsMax) {
    errors.push({ path: 'fields', message: `fields 最多 ${LIMITS.fieldsMax} 项` })
  }
  const seen = new Set()
  fields.forEach((field, index) => {
    const result = validateField(field, `fields[${index}]`)
    errors.push(...result.errors)
    const name = field?.name
    if (typeof name === 'string') {
      if (seen.has(name)) errors.push({ path: `fields[${index}].name`, message: `字段名重复：${name}` })
      seen.add(name)
    }
  })
  return { ok: errors.length === 0, errors }
}

/**
 * 校验一张完整的 genui 载荷（SSE 帧 / 历史回放 / render_ui 的产物）。
 * 只校验形状与白名单，不校验用户提交的 values。
 */
export function validateInteraction(payload) {
  const errors = []
  if (!isPlainObject(payload)) return { ok: false, errors: [{ path: '', message: 'payload 必须是对象' }] }
  if (payload.schemaVersion !== GENUI_SCHEMA_VERSION) {
    errors.push({ path: 'schemaVersion', message: `不支持的 schemaVersion：${payload.schemaVersion}` })
  }
  if (typeof payload.interactionId !== 'string' || !payload.interactionId) {
    errors.push({ path: 'interactionId', message: 'interactionId 必填' })
  }
  if (!GENUI_KINDS.includes(payload.kind)) {
    errors.push({ path: 'kind', message: `kind 必须是 ${GENUI_KINDS.join(' | ')} 之一` })
  }
  if (typeof payload.title !== 'string' || !payload.title.trim()) {
    errors.push({ path: 'title', message: 'title 必填且非空' })
  } else if (payload.title.length > LIMITS.titleMax) {
    errors.push({ path: 'title', message: `title 不能超过 ${LIMITS.titleMax} 字符` })
  }
  for (const key of ['submitLabel', 'cancelLabel']) {
    if (payload[key] !== undefined) {
      if (typeof payload[key] !== 'string' || payload[key].length > LIMITS.submitLabelMax) {
        errors.push({ path: key, message: `${key} 必须是不超过 ${LIMITS.submitLabelMax} 字符的字符串` })
      }
    }
  }
  if (payload.status !== undefined && !GENUI_STATUSES.includes(payload.status)) {
    errors.push({ path: 'status', message: `status 必须是 ${GENUI_STATUSES.join(' | ')} 之一` })
  }
  errors.push(...validateFields(payload.fields).errors)
  return { ok: errors.length === 0, errors }
}

/** 表单初始值：default 能通过约束就用 default，否则按类型给空值 */
export function initialValues(fields) {
  const values = {}
  for (const field of fields || []) {
    if (field?.default !== undefined && !checkConstraints(field, field.default)) {
      values[field.name] = Array.isArray(field.default) ? [...field.default] : field.default
    } else if (field?.type === 'string[]') {
      values[field.name] = []
    } else if (field?.type === 'boolean') {
      values[field.name] = false
    } else if (field?.type === 'number' || field?.type === 'integer' || field?.type === 'enum') {
      // 数字/选择类在 specs 里是 `nullable`，未选就是 null —— 用 '' 会在前端被当字符串渲染
      values[field.name] = null
    } else {
      values[field.name] = ''
    }
  }
  return values
}

/**
 * 校验用户提交的 values。**这是动作端点的业务约束校验**。
 *
 * 只认 fields 里声明过的 name；未知字段直接拒绝（不静默丢弃 —— 静默丢弃会让
 * 前端以为值进去了）。返回 fieldErrors 供前端逐字段标红。
 *
 * @returns {{ok: boolean, fieldErrors: Record<string, string>, errors: Array<{path: string, message: string}>, values?: object}}
 */
export function validateValues(fields, values) {
  const fieldErrors = {}
  const errors = []
  const fail = (name, message) => {
    if (!fieldErrors[name]) fieldErrors[name] = message
    errors.push({ path: `values.${name}`, message })
  }
  if (!isPlainObject(values)) {
    return { ok: false, fieldErrors: {}, errors: [{ path: 'values', message: 'values 必须是对象' }], values: {} }
  }
  /** 规范化后的值：只保留声明过的字段；可选的空值归为 null/[]，避免 "" 与未填混在一起 */
  const normalized = {}
  for (const field of fields || []) {
    if (!(field.name in values)) continue
    const value = values[field.name]
    if (field.type === 'string[]') normalized[field.name] = Array.isArray(value) ? [...value] : []
    else if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) normalized[field.name] = null
    else normalized[field.name] = value
  }
  const byName = new Map((fields || []).map((field) => [field.name, field]))
  for (const key of Object.keys(values)) {
    if (!byName.has(key)) fail(key, '未声明的字段')
  }
  for (const field of fields || []) {
    const value = values[field.name]
    const empty = value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)
    if (empty) {
      if (field.required) fail(field.name, '此项必填')
      continue
    }
    if (!scalarMatchesType(value, field.type)) {
      fail(field.name, '类型不符')
      continue
    }
    const problem = checkConstraints(field, value)
    if (problem) fail(field.name, problem)
  }
  return { ok: errors.length === 0, fieldErrors, errors, values: normalized }
}

/**
 * 历史回放里的已提交值：单值展示截断到 ≤200 字符（G7）。只影响展示，库里保留原值。
 */
export function sanitizeValuesForDisplay(fields, values) {
  const out = {}
  const max = LIMITS.displayValueMax
  for (const field of fields || []) {
    if (!values || !(field.name in values)) continue
    const raw = values[field.name]
    if (Array.isArray(raw)) {
      const parts = raw.map((item) => String(item))
      let acc = []
      let used = 0
      for (const part of parts) {
        const clipped = part.length > max ? `${part.slice(0, max)}…` : part
        if (used + clipped.length > max) { acc.push('…'); break }
        acc.push(clipped)
        used += clipped.length
      }
      out[field.name] = acc.join('、').slice(0, max)
    } else if (typeof raw === 'string') {
      out[field.name] = raw.length > max ? `${raw.slice(0, max)}…` : raw
    } else {
      out[field.name] = raw
    }
  }
  return out
}

/** artifact-config 的规范字段（P2 场景 3：只做 kind/title/language/entry + scope） */
export const ARTIFACT_CONFIG_KINDS = ['web', 'vue', 'markdown', 'mermaid', 'svg', 'code']

export function buildArtifactConfigFields() {
  return [
    {
      name: 'kind', label: '作品类型', type: 'enum', required: true, default: 'web',
      enum: [...ARTIFACT_CONFIG_KINDS],
      description: 'web=多文件网页 / vue=Vue 组件项目 / markdown=文档 / mermaid=图 / svg=矢量图 / code=代码',
    },
    { name: 'title', label: '标题', type: 'string', required: true, minLength: 1, maxLength: 80 },
    { name: 'language', label: '语言（code 时填写）', type: 'string', required: false, maxLength: 24, description: '如 python / sql / yaml' },
    { name: 'entry', label: '入口文件', type: 'string', required: false, maxLength: 120, description: '相对路径，必须落在 files 内' },
    { name: 'scope', label: '内容范围与要求', type: 'textarea', required: false, maxLength: 500, description: '自由文本，会交给生成过程，不作为作品元数据' },
  ]
}

/**
 * artifact-config：规范字段 + 模型允许做的少量覆盖。
 *
 * 模型不能新增字段，也不能改类型/约束；只允许给 default，以及给 `entry` 提供候选 enum
 * （G5：entry 候选只由 Agent 在 fields 里给，前端不额外拉接口）。
 * @returns {{ok: boolean, fields?: Array, errors: Array<{path: string, message: string}>}}
 */
export function mergeArtifactConfigFields(modelFields) {
  const fields = buildArtifactConfigFields()
  if (modelFields === undefined) return { ok: true, fields, errors: [] }
  if (!Array.isArray(modelFields)) {
    return { ok: false, errors: [{ path: 'fields', message: 'fields 必须是数组' }] }
  }
  const errors = []
  const byName = new Map(fields.map((field) => [field.name, field]))
  for (let i = 0; i < modelFields.length; i += 1) {
    const given = modelFields[i]
    const at = `fields[${i}]`
    if (!isPlainObject(given) || typeof given.name !== 'string' || !byName.has(given.name)) {
      errors.push({ path: `${at}.name`, message: `artifact-config 只允许字段：${[...byName.keys()].join(' / ')}` })
      continue
    }
    const target = byName.get(given.name)
    const extraKeys = Object.keys(given).filter((key) => key !== 'name' && key !== 'default' && key !== 'enum')
    if (extraKeys.length) {
      errors.push({ path: `${at}.${extraKeys[0]}`, message: `artifact-config 的字段只允许提供 default${given.name === 'entry' ? ' 与 enum（entry 候选）' : ''}；不允许改 ${extraKeys.join('/')}` })
      continue
    }
    if (given.default !== undefined) {
      const candidate = { ...target, default: given.default }
      const result = validateField(candidate, at)
      if (!result.ok) errors.push(...result.errors)
      else target.default = given.default
    }
    if (given.enum !== undefined) {
      if (given.name !== 'entry') {
        errors.push({ path: `${at}.enum`, message: '只有 entry 字段可以给 enum 候选' })
        continue
      }
      if (!Array.isArray(given.enum) || !given.enum.length || !given.enum.every((item) => typeof item === 'string' && item.length <= 120)) {
        errors.push({ path: `${at}.enum`, message: 'entry 的 enum 必须是非空字符串数组（每项 ≤120 字符）' })
        continue
      }
      target.type = 'enum'
      target.enum = [...new Set(given.enum)]
      delete target.maxLength
    }
  }
  if (errors.length) return { ok: false, errors }
  return { ok: true, fields, errors: [] }
}

/** 规范化 JSON（键排序），用于稳定 hash —— 不能依赖对象字面量顺序 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}
