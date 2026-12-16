/**
 * render_ui —— Agent 受控生成 GenUI 表单卡片。
 *
 * 模型只能产出 P2 契约的 fields[]（安全子集），不能写 json-render Spec：
 * Spec 由 shared/genui/catalog.js 的 deriveSpec() 确定性派生，再用共享 Catalog
 * 校验。非法字段/属性/类型/敏感字段名一律返回 `{ok:false, code, errors}`，模型据此
 * 自我修正（与 artifact 工具同一套路：校验失败走 ok:false 而不是抛异常）。
 *
 * 三个 kind：
 *   clarification  需求澄清 —— fields 由模型给出
 *   skill-params   技能参数 —— fields 来自技能根目录的 ui.schema.json（模型不能自己编），
 *                  技能没有/非法 schema 时拒绝（legacy 技能根本不会走到这里）
 *   artifact-config 作品配置 —— 规范字段固定（kind/title/language/entry/scope），
 *                  模型只能给 default 与 entry 的 enum 候选
 *
 * 结果：content 只放一小段 JSON（模型下一步要读的摘要），完整 genui 载荷放 details
 * （pi 落盘 JSONL；events.js 从 details 发 genui SSE 帧，不走被截断的 preview）。
 */
import { randomUUID } from 'node:crypto'

import { textResult } from './plugin-api.js'
import { buildInteraction } from '../../shared/genui/catalog.js'
import { GENUI_KINDS, LIMITS, validateInteraction, mergeArtifactConfigFields } from '../../shared/genui/fields.js'
import { resolveSkillUiSchema } from '../genui/skills.js'

const FIELD_ITEM = {
  type: 'object',
  properties: {
    name: { type: 'string', description: '字段名：小写字母开头，字母数字下划线，≤64，如 topic' },
    label: { type: 'string', description: '显示标签（必填，≤80 字符）' },
    type: {
      type: 'string',
      enum: ['string', 'number', 'integer', 'boolean', 'enum', 'date', 'textarea', 'string[]'],
      description: '字段类型。string[] = 多值（带 enum 是多选，不带是标签输入）',
    },
    required: { type: 'boolean', description: '是否必填' },
    default: { description: '默认值，必须符合该字段的类型与约束' },
    description: { type: 'string', description: '给用户看的说明（≤300 字符）' },
    enum: { type: 'array', items: {}, description: 'enum / string[] 的允许值（非空、无重复）' },
    min: { type: 'number', description: 'number/integer 最小值' },
    max: { type: 'number', description: 'number/integer 最大值' },
    minLength: { type: 'number', description: 'string/textarea 最小长度' },
    maxLength: { type: 'number', description: 'string/textarea 最大长度' },
    pattern: { type: 'string', description: 'string/textarea 的正则约束' },
    maxItems: { type: 'number', description: 'string[] 最多几项' },
  },
  // 只有 name 是 JSON Schema 层的必填：artifact-config 只允许 name/default/enum（label/type/required
  // 由后端规范字段提供），clarification 的 label/type/required 由 validateFields 逐字段报错。
  required: ['name'],
}

const SCHEMA = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: GENUI_KINDS,
      description: 'clarification=向用户澄清需求 / skill-params=收集技能参数 / artifact-config=确认作品配置',
    },
    title: { type: 'string', description: '表单标题（必填，≤200 字符）' },
    description: { type: 'string', description: '表单说明（可选，≤300 字符）' },
    submitLabel: { type: 'string', description: '提交按钮文案（可选）' },
    cancelLabel: { type: 'string', description: '取消按钮文案（可选）' },
    skillName: {
      type: 'string',
      description: 'kind=skill-params 时必填：要收集参数的技能名（必须已启用）。此时不要传 fields，字段来自技能声明',
    },
    fields: {
      type: 'array',
      description: '字段定义。clarification 必填；skill-params 禁止传；artifact-config 可只传 default/entry 候选',
      items: FIELD_ITEM,
    },
  },
  required: ['kind', 'title'],
}

const DESCRIPTION = [
  '在对话里展示一张**结构化表单卡片**，让用户填写/确认后再继续任务。适合：需求有歧义需要澄清（kind=clarification）、技能需要用户提供参数（kind=skill-params）、创建作品前确认配置（kind=artifact-config）。',
  '',
  '**调用后这一轮就结束**：表单会渲染给用户，用户提交后会以新的用户消息把答案带回来继续。不要在调用后假设用户已经填写，也不要重复调用同一个表单。',
  '',
  '**字段规则（只能使用这些属性，多一个都会被拒绝）**：',
  `- name 匹配 ^[a-z][a-zA-Z0-9_]{0,63}$；label 必填；type 取 ${'string / number / integer / boolean / enum / date / textarea / string[]'}；required 必填布尔值。`,
  '- 可选：default、description、enum（仅 enum / string[]）、min/max（number/integer）、minLength/maxLength/pattern（string/textarea）、maxItems（string[]）。',
  '- **禁止收集密码、令牌、密钥、Cookie 等凭据字段**（字段名含 password/token/key/secret 等会被拒绝）。凭据走平台既有通道，不能经表单收集。',
  '- 字段不要太多：只问真正阻塞任务的；能推断的给 default。',
  '',
  '**三种 kind**：',
  '- clarification：fields 必填，每字段都要有 name/label/type/required。',
  '- skill-params：必须传 skillName，且**不要传 fields** —— 字段来自该技能的 ui.schema.json 声明，你无法也不得编造。技能没有声明时本工具会报错，此时直接按技能原有方式继续。',
  '- artifact-config：只需传 kind/title（以及可选的 title/language/entry 的 default 与 entry 的候选 enum）。确认通过之前不要调用 artifact.create。',
  '',
  '返回 { ok:true, interactionId, kind, fieldCount } 表示表单已经展示；如果返回 ok:false，按 errors 修正参数后重试（同一轮内）。',
].join('\n')

function fail(code, message, errors = []) {
  return textResult(JSON.stringify({ ok: false, code, error: message, errors }, null, 2), { ok: false, code, error: message, errors })
}

export function registerGenuiTool(api) {
  const genuiConfig = api.config?.genui || {}
  const store = genuiConfig.store

  api.registerTool({
    name: 'render_ui',
    label: 'GenUI 表单',
    description: DESCRIPTION,
    parameters: SCHEMA,
    async execute(_toolCallId, params) {
      if (!genuiConfig.enabled || !store) {
        return fail('genui_disabled', '当前部署未启用 GenUI（render_ui 不可用），请直接用文字向用户提问')
      }
      const username = api.ctx.username
      const sessionKey = api.ctx.sessionKey
      if (!username || !sessionKey) {
        return fail('internal', '缺少会话上下文，无法创建交互')
      }
      const kind = String(params?.kind || '').trim()
      if (!GENUI_KINDS.includes(kind)) {
        return fail('invalid_fields', `kind 必须是 ${GENUI_KINDS.join(' / ')} 之一`, [{ path: 'kind', message: '不支持的 kind' }])
      }
      const title = String(params?.title || '').trim()
      if (!title) return fail('invalid_fields', 'title 必填', [{ path: 'title', message: 'title 必填' }])
      if (title.length > LIMITS.titleMax) {
        return fail('invalid_fields', `title 不能超过 ${LIMITS.titleMax} 字符`, [{ path: 'title', message: '过长' }])
      }

      let fields
      let skill = null

      if (kind === 'skill-params') {
        if (params?.fields !== undefined) {
          return fail('invalid_fields', 'skill-params 的字段来自技能声明，不要传 fields', [{ path: 'fields', message: '禁止传 fields' }])
        }
        const skillName = String(params?.skillName || '').trim()
        if (!skillName) {
          return fail('invalid_fields', 'skill-params 必须传 skillName', [{ path: 'skillName', message: '必填' }])
        }
        const candidates = genuiConfig.skills || []
        const found = candidates.find((item) => item?.name === skillName)
        if (!found) {
          return fail('skill_not_found', `当前会话没有可用技能 ${skillName}（或未启用/不在当前 agent 的允许清单内）`)
        }
        const resolved = await resolveSkillUiSchema(found)
        if (resolved.status === 'legacy') {
          return fail('skill_has_no_ui_schema', `技能 ${skillName} 没有 ui.schema.json 声明，不能收集参数；请按技能原有说明继续`)
        }
        if (resolved.status === 'invalid') {
          return fail('invalid_skill_schema', `技能 ${skillName} 的 ui.schema.json 不合法，已回退旧行为`, resolved.diagnostics)
        }
        fields = resolved.fields
        skill = { name: skillName, scope: resolved.scope || found.scope || '', identityHash: resolved.identityHash }
      } else if (kind === 'artifact-config') {
        const merged = mergeArtifactConfigFields(params?.fields)
        if (!merged.ok) return fail('invalid_fields', 'artifact-config 字段不合法', merged.errors)
        fields = merged.fields
      } else {
        fields = params?.fields
      }

      const interactionId = `gi_${randomUUID().replace(/-/g, '').slice(0, 12)}`
      const built = buildInteraction({
        interactionId,
        kind,
        title,
        description: params?.description,
        fields,
        submitLabel: params?.submitLabel,
        cancelLabel: params?.cancelLabel,
      })
      if (!built.ok) {
        return fail('invalid_fields', '表单字段未通过校验', built.errors)
      }
      const genui = built.genui
      const checked = validateInteraction(genui)
      if (!checked.ok) {
        return fail('invalid_fields', '表单未通过契约校验', checked.errors)
      }

      const created = await store.create({ username, sessionKey, interaction: genui, skill })
      if (!created.ok) {
        return fail('internal', '交互 id 冲突，请重试')
      }

      await genuiConfig.onCreated?.(interactionId)
      // 模型下一步只需知道"表单已经展示"，完整载荷在 details（→ genui 帧 / JSONL）
      return textResult(
        JSON.stringify({
          ok: true,
          interactionId,
          kind,
          fieldCount: genui.fields.length,
          note: '表单已展示给用户，等待用户提交。本轮可以正常收尾，不要假设用户已填写，也不要重复展示同一张表单。',
        }),
        { ok: true, genui: { ...genui, status: created.record.status } },
      )
    },
  })
}

export const genuiPlugin = {
  id: 'ap-genui',
  register: registerGenuiTool,
}
