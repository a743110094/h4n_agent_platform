/**
 * 技能 UI 声明（ui.schema.json）的解析、校验与身份 hash。
 *
 * 契约（P2 场景 2 + 补充 B）：
 *   - 兼容判定只看**技能根目录**（与 SKILL.md 同目录）的精确相对路径 `ui.schema.json`。
 *     不存在 = legacy：完全不发 GenUI，行为与从前一样。**不从 SKILL.md frontmatter 猜**。
 *   - 存在但非法 = 记录诊断并回退旧行为（不交给模型/浏览器）。
 *   - 合法 schema：root object / properties / required / additionalProperties:false，
 *     只有 scalar 字段；含 password/token/key 等敏感字段直接拒绝。
 *   - 身份 hash 基于**稳定规范化后的声明 + 技能内容**（相对路径 + 内容摘要），
 *     不含临时绝对路径（工作区搬迁/多副本不能误判版本）。
 *   - 提交时重查当前技能状态，hash 不一致 → schema_changed（不套新 schema 执行旧 interaction）。
 */
import { createHash } from 'node:crypto'
import { readFile, readdir, lstat } from 'node:fs/promises'
import path from 'node:path'

import { canonicalJson, isSensitiveName, validateFields, LIMITS } from '../../shared/genui/fields.js'

/** 与 skill-materializer 同一组跳过目录：不是技能契约的一部分 */
const SKIP_ENTRIES = new Set(['node_modules', '__pycache__', '.git', '.venv', '.DS_Store'])
const MAX_FILES = 200
const MAX_TOTAL_BYTES = 8 * 1024 * 1024

const SCHEMA_FILE = 'ui.schema.json'

/** JSON Schema 属性 → GenUI Field。只接受 scalar；任何复合类型都拒绝（诊断返回给调用方） */
function toField(name, property, required, at) {
  const errors = []
  if (!property || typeof property !== 'object' || Array.isArray(property)) {
    return { errors: [{ path: at, message: '属性定义必须是对象' }] }
  }
  if (isSensitiveName(name) || property.sensitive === true) {
    return { errors: [{ path: at, message: `字段 ${name} 是敏感/凭据字段，技能 schema 禁止收集` }] }
  }
  const allowed = new Set([
    'type', 'enum', 'default', 'description', 'title', 'minLength', 'maxLength', 'pattern',
    'minimum', 'maximum', 'x-genui-label',
  ])
  for (const key of Object.keys(property)) {
    if (!allowed.has(key)) errors.push({ path: `${at}.${key}`, message: `ui.schema.json 不支持的属性：${key}（仅支持 scalar 字段）` })
  }
  const rawType = property.type
  if (!['string', 'number', 'integer', 'boolean'].includes(rawType)) {
    errors.push({ path: `${at}.type`, message: 'type 只能是 string / number / integer / boolean' })
    return { errors }
  }
  const label = typeof property['x-genui-label'] === 'string' && property['x-genui-label'].trim()
    ? property['x-genui-label'].trim()
    : (typeof property.title === 'string' && property.title.trim() ? property.title.trim() : name)

  let type = rawType
  if (Array.isArray(property.enum)) {
    if (property.enum.some(value => rawType === 'integer' ? !Number.isInteger(value) : typeof value !== rawType)) {
      errors.push({ path: `${at}.enum`, message: '枚举值必须符合声明类型' })
    }
    if (rawType === 'string' || rawType === 'number' || rawType === 'integer') type = 'enum'
    else errors.push({ path: `${at}.enum`, message: 'enum 只能用于 string / number / integer' })
  }

  const field = {
    name,
    label: label.slice(0, LIMITS.labelMax),
    type,
    required: Boolean(required),
    ...(typeof property.description === 'string' ? { description: property.description.slice(0, LIMITS.descriptionMax) } : {}),
    ...(property.default !== undefined ? { default: property.default } : {}),
    ...(Array.isArray(property.enum) ? { enum: [...property.enum] } : {}),
    ...(type === 'enum' && Array.isArray(property.enum) ? {} : {}),
    ...(typeof property.minLength === 'number' ? { minLength: property.minLength } : {}),
    ...(typeof property.maxLength === 'number' ? { maxLength: property.maxLength } : {}),
    ...(typeof property.pattern === 'string' ? { pattern: property.pattern } : {}),
    ...(typeof property.minimum === 'number' ? { min: property.minimum } : {}),
    ...(typeof property.maximum === 'number' ? { max: property.maximum } : {}),
  }
  // enum 字段的类型要按值的种类判：string enum → enum；number/integer enum → enum（isScalar 都认）
  return { field, errors }
}

/**
 * 解析并校验 ui.schema.json 文本。
 * @returns {{ok: boolean, fields?: Array, errors: Array<{path: string, message: string}>}}
 */
export function parseSkillUiSchema(raw) {
  let doc
  try {
    doc = JSON.parse(String(raw))
  } catch (error) {
    return { ok: false, errors: [{ path: '', message: `ui.schema.json 不是合法 JSON：${error.message}` }] }
  }
  const errors = []
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: [{ path: '', message: 'ui.schema.json 根必须是 object' }] }
  }
  for (const key of Object.keys(doc)) {
    if (!['$schema', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties'].includes(key)) {
      errors.push({ path: key, message: `ui.schema.json 根不支持的键：${key}` })
    }
  }
  if (doc.type !== 'object') errors.push({ path: 'type', message: '根 type 必须是 object' })
  if (doc.additionalProperties !== false) errors.push({ path: 'additionalProperties', message: '根必须声明 additionalProperties:false' })
  if (!doc.properties || typeof doc.properties !== 'object' || Array.isArray(doc.properties)) {
    errors.push({ path: 'properties', message: 'properties 必须是对象' })
    return { ok: false, errors }
  }
  const names = Object.keys(doc.properties)
  if (!names.length) errors.push({ path: 'properties', message: 'properties 不能为空' })
  if (names.length > LIMITS.fieldsMax) errors.push({ path: 'properties', message: `字段不能超过 ${LIMITS.fieldsMax} 个` })
  const required = doc.required === undefined ? [] : doc.required
  if (!Array.isArray(required) || !required.every((item) => typeof item === 'string')) {
    errors.push({ path: 'required', message: 'required 必须是字符串数组' })
    return { ok: false, errors }
  } else {
    for (const name of required) {
      if (!names.includes(name)) errors.push({ path: `required.${name}`, message: `required 里的 ${name} 不在 properties 中` })
    }
  }
  if (doc.title !== undefined && typeof doc.title !== 'string') errors.push({ path: 'title', message: 'title 必须是字符串' })
  if (doc.description !== undefined && typeof doc.description !== 'string') errors.push({ path: 'description', message: 'description 必须是字符串' })

  const fields = []
  for (const name of names) {
    if (!/^[a-z][a-zA-Z0-9_]{0,63}$/.test(name)) {
      errors.push({ path: `properties.${name}`, message: '字段名必须匹配 ^[a-z][a-zA-Z0-9_]{0,63}$' })
      continue
    }
    const converted = toField(name, doc.properties[name], required.includes(name), `properties.${name}`)
    if (converted.errors.length) errors.push(...converted.errors)
    if (converted.field) fields.push(converted.field)
  }
  if (errors.length) return { ok: false, errors }

  // 复用共享字段校验：min<=max、enum 唯一、pattern 可编译、default 合规、sensitive 名字等
  const validated = validateFields(fields)
  if (!validated.ok) return { ok: false, errors: validated.errors.map((item) => ({ path: `properties.${item.path.replace(/^fields\[\d+\]\.?/, '')}`, message: item.message })) }
  return { ok: true, fields, errors: [], title: doc.title || '', description: doc.description || '' }
}

/** 一个技能根目录：SKILL.md 所在目录。单文件技能（baseDir 是共享的）不视为技能根 */
export function skillRootOf(skill) {
  const filePath = String(skill?.filePath || '')
  if (!filePath) return ''
  return path.basename(filePath) === 'SKILL.md' ? path.dirname(filePath) : ''
}

async function listSkillFiles(root) {
  const files = []
  let total = 0
  async function walk(dir, rel) {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (SKIP_ENTRIES.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        await walk(full, nextRel)
        continue
      }
      if (!entry.isFile()) continue
      const stat = await lstat(full)
      total += stat.size
      if (files.length >= MAX_FILES || total > MAX_TOTAL_BYTES) {
        throw new Error(`技能目录超过上限（${MAX_FILES} 个文件 / ${MAX_TOTAL_BYTES} 字节）`)
      }
      files.push({ rel: nextRel, full })
    }
  }
  await walk(root, '')
  return files
}

/**
 * 技能身份：规范化声明（schema 文本）+ 技能内容（相对路径 + 内容）的 hash。
 * 不包含绝对路径 → 跨部署/搬迁不会误判版本。
 */
async function computeIdentity(root, schemaRaw) {
  const files = await listSkillFiles(root)
  const hash = createHash('sha256')
  hash.update('genui-skill-identity-v1\n')
  hash.update(canonicalJson({ schema: schemaRaw === null ? null : String(schemaRaw) }))
  hash.update('\n')
  for (const file of files) {
    const content = await readFile(file.full)
    hash.update(`${file.rel}\u0000${createHash('sha256').update(content).digest('hex')}\n`)
  }
  return `s_${hash.digest('hex').slice(0, 32)}`
}

/**
 * 解析一个技能的 GenUI 声明。
 *
 * @param {object} skill pi 的 Skill（含 filePath；scope 由调用方打上 platform/personal）
 * @returns {Promise<{status: 'legacy'|'invalid'|'ok', fields?: Array, title?: string, description?: string,
 *   identityHash?: string, scope?: string, root?: string, skillName: string, diagnostics?: Array}>}
 */
export async function resolveSkillUiSchema(skill) {
  const skillName = String(skill?.name || '')
  const root = skillRootOf(skill)
  if (!root) return { status: 'legacy', skillName, diagnostics: [] }
  const schemaPath = path.join(root, SCHEMA_FILE)
  let schemaRaw
  try {
    schemaRaw = await readFile(schemaPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { status: 'legacy', skillName, scope: skill.scope || '', root, diagnostics: [] }
    return { status: 'invalid', skillName, scope: skill.scope || '', root, diagnostics: [{ path: SCHEMA_FILE, message: error?.message || String(error) }] }
  }
  const parsed = parseSkillUiSchema(schemaRaw)
  if (!parsed.ok) {
    return { status: 'invalid', skillName, scope: skill.scope || '', root, diagnostics: parsed.errors }
  }
  let identityHash
  try {
    identityHash = await computeIdentity(root, schemaRaw)
  } catch (error) {
    return { status: 'invalid', skillName, scope: skill.scope || '', root, diagnostics: [{ path: '', message: error?.message || String(error) }] }
  }
  return {
    status: 'ok',
    skillName,
    scope: skill.scope || '',
    root,
    identityHash,
    fields: parsed.fields,
    title: parsed.title || '',
    description: parsed.description || '',
    diagnostics: [],
  }
}

/** 在最终合并（个人覆盖平台）且已启用/已按 agent 白名单筛选的技能列表里按名字找 */
export function findSkillByName(skills, name) {
  return (skills || []).find((skill) => skill?.name === name) || null
}
