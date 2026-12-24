import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { connectorData, validateConnector } from '../../mcp/migration.js'
import { AppError, Errors } from '../../errors.js'

const text = z.string().trim().min(1).max(256)
const rootKind = z.enum(['agent', 'skill', 'connector'])
const version = z.int().positive()
const selection = z.array(z.strictObject({ kind: rootKind, id: text, version: version.optional() })).min(1).max(100)
const key = z.string().regex(/^r[1-9]\d{0,3}$/)
const keys = z.array(key).max(500).refine(a => new Set(a).size === a.length)
const schema = z.strictObject({
  formatVersion: z.literal(1), exportedAt: z.iso.datetime(), roots: keys,
  resources: z.array(z.strictObject({
    key, kind: z.enum([...rootKind.options, 'knowledge']), schemaVersion: z.literal(1), external: z.boolean(),
    sourceVersion: z.union([version, z.string()]), digest: z.string(), data: z.unknown(), dependencies: keys,
  })).min(1).max(500),
})
const mappingSchema = z.record(key, z.strictObject({ action: z.enum(['create', 'reuse']), target: z.string().trim().max(256), url: z.string().max(4096).optional() }))
const strings = z.array(z.string())
const fields = z.strictObject({ name: z.string(), domain: z.string(), description: z.string(), systemPrompt: z.string(),
  tags: strings, tools: strings, starterPrompts: strings, welcomeWords: z.string(),
  // Nested fields are checked by agents.validateContent during import.
  welcomeDesign: z.object({}).passthrough().optional() })
const references = { skill: 'skills', connector: 'mcpServerIds', knowledge: 'knowledgeBaseIds' }
const limit = 16 * 1024 * 1024

function check(ok, message) {
  if (!ok) throw Errors.badRequest(message)
}
function parse(type, value, label) {
  const result = type.safeParse(value)
  if (!result.success) throw Errors.badRequest(`${label}.${result.error.issues[0].path.join('.')} 格式不正确`)
  return result.data
}
function hash(value) {
  const json = JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
  return createHash('sha256').update(json).digest('hex')
}
function agentData(content) {
  return Object.fromEntries(Object.keys(fields.shape).filter(k => content[k] != null).map(k => [k, content[k]]))
}
function digest({ kind, data, dependencies, external }) {
  return hash({ kind, data, dependencies, external })
}

async function exportBundle(roots, { username, agents, admin, catalog, available, skills, listed }) {
  const bundle = { formatVersion: 1, exportedAt: new Date().toISOString(), roots: [], resources: [] }
  const seen = new Map()
  let bytes = 0
  async function add(kind, id, requested) {
    const ref = JSON.stringify([kind, id, requested])
    if (seen.has(ref)) return seen.get(ref)
    const dependencies = []
    let data, sourceVersion, external = false
    if (kind === 'agent') {
      check(agents?.enabled, '智能体未启用')
      const content = (await agents.get({ username, agentId: id, version: requested }))?.content
      check(content, '智能体或所选版本不可用')
      data = agentData(content)
      sourceVersion = content.version
      for (const [type, field] of Object.entries(references)) {
        for (const value of content[field]) {
          const target = type === 'connector' ? available.find(c => c.id === value)?.code : value
          check(target, '智能体引用的连接器不可用')
          dependencies.push(await add(type, target))
        }
      }
    } else if (kind === 'skill') {
      const skill = listed.find(s => s.name === id)
      check(skill, '技能不可用')
      external = skill.scope === 'platform'
      data = external ? { name: id } : await skills?.read(id)
      check(data, '用户技能不可读取')
    } else if (kind === 'connector') {
      external = !admin
      if (admin) check(Object.hasOwn(catalog.mcpServers, id), '连接器不存在')
      data = external ? { name: id } : connectorData(id, catalog.mcpServers[id])
    } else {
      external = true
      data = { name: `知识库 ${seen.size + 1}` }
    }
    const item = { kind, key: `r${seen.size + 1}`, schemaVersion: 1, external, data, dependencies }
    item.digest = digest(item)
    item.sourceVersion = sourceVersion ?? item.digest
    bytes += Buffer.byteLength(JSON.stringify(item))
    check(bytes <= limit && seen.size < 500, '迁移包超过 16 MiB 或 500 项，请分批导出')
    bundle.resources.push(item)
    seen.set(ref, item.key)
    return item.key
  }
  for (const root of roots) {
    if (root.kind === 'connector' && !admin) throw Errors.forbidden('仅管理员可导出连接器')
    check(root.kind === 'agent' || !root.version, '仅智能体可选版本')
    bundle.roots.push(await add(root.kind, root.id, root.version))
  }
  return bundle
}

function validate(bundle, { agents, skills }) {
  check(Buffer.byteLength(JSON.stringify(bundle)) <= limit, '迁移包超过 16 MiB')
  const byKey = new Map(bundle.resources.map(r => [r.key, r]))
  check(byKey.size === bundle.resources.length && bundle.roots.length, '资源键重复或未选择资源')
  const used = new Set(bundle.roots)
  for (const k of used) check(byKey.has(k) && (!byKey.get(k).external || byKey.get(k).kind === 'skill'), `${k} 根资源无效`)
  for (const r of bundle.resources) {
    const { kind, data, dependencies, external, sourceVersion } = r
    try {
      if (kind === 'agent') {
        check(!external && agents?.enabled && version.safeParse(sourceVersion).success, '智能体版本无效或未启用')
        parse(fields, data, 'data')
        check(isDeepStrictEqual(agents.validateContent(data), data), '智能体字段超限或格式错误')
        for (const k of dependencies) {
          check(byKey.has(k) && byKey.get(k).kind !== 'agent', `dependencies.${k} 无效`)
          used.add(k)
        }
      } else {
        check(!dependencies.length && sourceVersion === r.digest, '依赖或来源版本无效')
        if (external) parse(z.strictObject({ name: text }), data, 'data')
        else if (kind === 'connector') validateConnector(data)
        else {
          check(kind === 'skill' && skills, '技能工作区未启用或知识库不是外部引用')
          skills.validate(data, data?.name)
        }
      }
      check(digest(r) === r.digest, 'digest 摘要不符')
    } catch (error) { throw Errors.badRequest(`${r.key}: ${error.message}`) }
  }
  check(used.size === byKey.size, '迁移包含未引用资源')
}

function bindings(item, plans) {
  const result = { skills: [], mcpServerIds: [], knowledgeBaseIds: [] }
  for (const k of item.dependencies) {
    const dep = plans.get(k)
    result[references[dep.kind]].push(dep.id ?? dep.target)
  }
  return result
}

async function preview(bundle, mappings, ctx) {
  const { username, admin, agents, listed, skills, available, catalog, mcp } = ctx
  const plans = new Map()
  const reserved = new Set()
  const cards = bundle.resources.some(r => r.kind === 'agent') ? await agents.list({ username }) : []
  const entries = []
  const resources = bundle.resources.slice().sort((a, b) => Number(a.kind === 'agent') - Number(b.kind === 'agent'))
  const bound = new Set(resources.flatMap(r => r.dependencies))
  for (const r of resources) {
    const { kind, data, external, key } = r
    const name = data.code ?? data.name
    const mapping = mappings[key]
    let options = [], current, id, revision
    if (kind === 'agent') options = cards.map(({ id, name }) => ({ id, name }))
    if (kind === 'skill') options = listed.filter(s => s.enabled !== false).map(({ name }) => ({ id: name, name }))
    if (kind === 'connector') {
      const servers = admin && !bound.has(key) ? Object.entries(catalog.mcpServers).map(([code, s]) => ({ code, name: s.name })) : available
      options = servers.map(c => ({ id: c.code, name: `${c.name} (${c.code})` }))
    }
    const matches = options.filter(o => (kind === 'agent' ? o.name : o.id) === name)
    const match = matches.length === 1 ? matches[0] : null
    const action = mapping?.action ?? (external || match ? 'reuse' : 'create')
    const target = mapping?.target ?? match?.id ?? (external ? '' : name)
    const plan = { key, kind, name, action, target, options, external, differences: [] }
    plans.set(key, plan)
    try {
      check(target && (action === 'reuse' || !external), '请选择目标资源')
      const reuse = action === 'reuse'
      if (reuse && kind !== 'knowledge') check(options.some(o => o.id === target), '目标不可用或无权限')
      if (!reuse) {
        const slot = `${kind}:${target}`
        check(!reserved.has(slot) && !options.some(o => (kind === 'agent' ? o.name : o.id) === target), '名称冲突，请改名或复用')
        reserved.add(slot)
      }
      if (kind === 'connector') {
        if (reuse) {
          id = available.find(c => c.code === target)?.id ?? catalog?.mcpServers[target]?.id
          if (admin) current = connectorData(target, catalog.mcpServers[target])
        } else {
          check(admin, '仅管理员可新建连接器')
          check(mcp, '连接器未启用')
          check(mapping?.url, '请输入目标环境地址')
          entries.push({ key, data, target, url: mapping.url })
        }
      } else if (kind === 'skill') {
        if (reuse) {
          const skill = listed.find(s => s.name === target)
          if (skill.scope === 'personal') {
            current = await skills?.read(target)
            check(current, '目标技能不可读取')
          } else revision = hash(skill)
        } else {
          check(!listed.some(s => s.name === target), '技能名已存在')
          skills.validate(data, target)
        }
      } else if (kind === 'agent') {
        const refs = bindings(r, plans)
        if (reuse) {
          current = (await agents.get({ username, agentId: target }))?.content
          check(current, '目标智能体不可用')
          revision = current.version
        } else {
          const content = { ...data, name: target, ...refs }
          check(isDeepStrictEqual(agents.validateContent(content), content), '智能体名称或绑定无效')
        }
        if (current) plan.differences = Object.keys(refs).filter(k => !isDeepStrictEqual(refs[k], current[k]))
      }
      if (reuse && !external) {
        plan.differences.push(...Object.keys({ ...data, ...(kind === 'connector' ? current : {}) }).filter(k => !isDeepStrictEqual(data[k], current?.[k])))
        check(mapping || !plan.differences.length, '内容不同，请明确复用或改名新建')
      }
    } catch (error) { plan.error = error.message }
    plan.id = id
    plan.version = revision ?? (current ? digest({ ...r, data: current }) : undefined)
  }
  check(Object.keys(mappings).every(k => plans.has(k)), '映射包含未知资源')
  const items = [...plans.values()]
  const batch = { username, entries, version: catalog?.version }
  if (entries.length) {
    try {
      const errors = await mcp.importConnectors({ ...batch, dryRun: true })
      for (const { key, target } of entries) if (errors.has(target)) plans.get(key).error = errors.get(target)
    } catch (error) {
      for (const { key } of entries) plans.get(key).error = error.message
    }
  }
  const token = hash([username, admin, bundle, mappings, catalog?.version, items.map(({ options, ...rest }) => rest)])
  return { items, ready: items.every(i => !i.error), token, batch, plans, resources }
}

async function apply({ plans, resources, batch }, { username, agents, skills, mcp, runService }) {
  const undo = [], results = []
  const expectedRevision = batch.version === undefined ? undefined : batch.version + Number(batch.entries.length > 0)
  const reused = resources.filter(r => plans.get(r.key).action === 'reuse')
  async function verifyDependencies() {
    if (expectedRevision !== undefined) check(await mcp.revision() === expectedRevision, '连接器版本已变化')
    const listed = reused.some(r => r.kind === 'skill') ? await runService.listSkills({ username }) : []
    const available = reused.some(r => r.kind === 'connector') ? await mcp.listAvailable({ username }) : []
    for (const r of reused) {
      const { target, version, id } = plans.get(r.key)
      if (r.kind === 'skill') {
        const skill = listed.find(s => s.name === target && s.enabled !== false)
        check(skill && version === (skill.scope === 'personal' ? digest({ ...r, data: await skills.read(target) }) : hash(skill)), '技能已变化')
      }
      if (r.kind === 'connector' && resources.some(a => a.dependencies.includes(r.key))) {
        check(available.some(c => c.code === target && c.id === id), '连接器不可用')
      }
    }
  }
  try {
    if (batch.entries.length) {
      const created = await mcp.importConnectors({ ...batch, dryRun: false })
      undo.push([batch.entries.map(e => e.target).join(', '), created.undo])
      for (const p of plans.values()) if (p.kind === 'connector' && p.action === 'create') p.id = created.ids[p.target]
    }
    const pending = []
    for (const r of resources) {
      const p = plans.get(r.key)
      const { name, kind, action, target } = p
      const result = { kind, name, action, target, version: p.version ?? r.sourceVersion }
      results.push(result)
      if (kind === 'agent') pending.push({ r, result })
      if (action !== 'create') continue
      if (kind === 'skill') undo.push([target, await skills.create(r.data, target)])
      if (kind === 'connector') result.pending = `配置请求头并启用：${r.data.headerNames.join(', ')}`
    }
    await verifyDependencies()
    if (pending.length) await agents.withMigration({ username, expectedRevision }, async (store, atomic) => {
      const cards = await store.list({ username })
      for (const { r, result } of pending) {
        const { target, action, version } = result
        if (action === 'reuse') {
          check(cards.some(c => c.id === target && c.currentVersion === version), '智能体版本已变化')
          continue
        }
        check(!cards.some(c => c.name === target), '智能体名称已存在')
        const agent = await store.create({ username, ...r.data, name: target, ...bindings(r, plans) })
        result.target = agent.id
        result.version = agent.version
        if (!atomic) undo.push([agent.id, () => store.remove({ username, agentId: agent.id })])
      }
      await verifyDependencies()
    })
    return { results }
  } catch {
    const residual = []
    for (const [label, rollback] of undo.reverse()) {
      try { await rollback() } catch { residual.push(label) }
    }
    throw Errors.conflict(residual.length ? `导入失败，请人工核对并清理：${residual.join('、')}` : '导入失败，已撤销本次新增资源')
  }
}

export async function migrate(operation, body, context) {
  const { username, admin, mcp, runService, skillManager } = context
  const skills = skillManager?.enabled ? skillManager.migration(username) : null
  const roots = operation === 'export' ? parse(selection, body?.roots, 'roots') : null
  const bundle = roots ? null : parse(schema, body?.bundle, 'bundle')
  const has = kind => (roots ?? bundle.resources).some(r => r.kind === kind || (roots && r.kind === 'agent'))
  const ctx = { ...context, skills,
    listed: has('skill') ? await runService.listSkills({ username }) : [],
    catalog: has('connector') && mcp && admin ? await mcp.get() : {
      version: !roots && has('connector') && mcp ? await mcp.revision() : undefined, mcpServers: {},
    },
    available: has('connector') && mcp ? await mcp.listAvailable({ username }) : [] }
  try {
    if (roots) {
      const exported = await exportBundle(roots, ctx)
      validate(parse(schema, exported, 'bundle'), ctx)
      check(Buffer.byteLength(JSON.stringify(exported)) <= limit, '迁移包超过 16 MiB，请分批导出')
      return exported
    }
    validate(bundle, ctx)
    const plan = await preview(bundle, parse(mappingSchema, body.mappings ?? {}, 'mappings'), ctx)
    const { token, ready, items } = plan
    if (operation === 'preview') return { token, ready, items }
    if (!ready || token !== body.token) throw Errors.conflict('预检未通过或目标已变化，请重新预检')
    return await apply(plan, ctx)
  } catch (error) {
    if (error instanceof AppError) throw error
    throw Errors.badRequest('资源不可读取或迁移包格式错误')
  }
}
