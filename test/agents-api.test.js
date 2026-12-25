/**
 * agent 的 HTTP 接口。
 *
 * 这一层测的不是存储逻辑（那些在 agents.test.js），而是**只有经过 HTTP 才会犯的错**：
 *   1. 能力关掉时是 404 还是崩掉
 *   2. PATCH 不带 version 是 400、版本对不上是 409（而不是静默覆盖）
 *   3. 请求体里塞 `username` 改不到别人的东西
 *   4. 会话绑定 agent 时，悬空引用要被拦住
 */
import { test, describe, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createServer } from '../src/http/server.js'
import { migrate } from '../src/http/routes/migrations.js'
import { createAgentStore } from '../src/agents/store.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const testStorage = createMemoryStorage()
beforeEach(() => testStorage.reset())

const silentLogger = { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger } }

function buildConfig(dataDir, overrides = {}) {
  return {
    dataDir,
    auth: { mode: 'dev' },
    llm: { mode: 'db' },
    sandbox: { mode: 'none' },
    bridge: { enabled: false, browserCookieDomains: [] },
    limits: { bodyLimitBytes: 256 * 1024, maxConcurrentRuns: 8, maxRunsPerUser: 2 },
    projects: { enabled: true },
    agents: { enabled: true },
    devConsole: false,
    webUi: false,
    ...overrides,
  }
}

async function startServer(dataDir, { config = buildConfig(dataDir) } = {}) {
  const store = createMemorySessionStore()
  const agents = createAgentStore({ storage: testStorage, config, logger: silentLogger })

  const app = createServer({
    config,
    logger: silentLogger,
    identity: { resolve: async (req) => ({ username: req.headers['x-username'] || 'u1', credential: 'sso=fake' }) },
    broker: { getLlmAccess: async () => ({ models: [], user: null }), invalidate() {} },
    runService: {
      snapshot: () => ({ activeRuns: 0, budget: 8, perUserLimit: 2, users: [] }),
      listSkills: () => [], abort: () => ({ ok: true }), execute: async () => ({ runId: 'r', durationMs: 1, finalText: '' }),
    },
    store, agents,
    mcp: { listAvailable: async ({ username }) => username === 'u1' ? [{ id: 'docs', name: 'Docs' }] : [] },
    metrics: { snapshot: () => ({}) },
  })
  await app.listen(0)
  return { app, base: `http://127.0.0.1:${app.server.address().port}`, store, agents }
}

function client(base) {
  const call = async (method, url, body, username = 'u1') => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: { 'X-Username': username, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : null }
  }
  return {
    get: (url, username) => call('GET', url, null, username),
    post: (url, body, username) => call('POST', url, body, username),
    patch: (url, body, username) => call('PATCH', url, body, username),
    del: (url, username) => call('DELETE', url, null, username),
  }
}

let dataDir
let server
let api

beforeEach(async () => {
  if (server) await server.app.close({ timeoutMs: 500 })
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = await mkdtemp(path.join(tmpdir(), 'ap-agents-'))
  server = await startServer(dataDir)
  api = client(server.base)
})
after(async () => {
  if (server) await server.app.close({ timeoutMs: 500 })
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
})

test('欢迎页只公开发布的版本，草稿、旧版本和其他账号隔离', async () => {
  const welcomeDesign = { icon: 'sparkle', title: '助手', subtitle: '你好', cards: [
    { icon: 'chart', label: '汇总', description: '按类型统计', prompt: '汇总我的待办' },
  ] }
  const res = await api.post('/v1/agents', { name: '助手', systemPrompt: 'secret', welcomeDesign,
    welcomeWords: 'private', mcpServerIds: ['docs'], starterPrompts: ['legacy', 'private'] })
  assert.equal(res.status, 201)
  const path = '/v1/agents/' + res.body.agent.id
  const publication = path + '/publication'
  const view = '/v1/agents/market_' + res.body.agent.id
  const getPublic = async () => (await api.get(view, 'u2')).body.agent
  assert.equal((await api.get(path, 'u2')).status, 404)
  assert.equal((await api.patch(path, { version: 1, welcomeDesign: { ...welcomeDesign, tools: [] } })).status, 400)
  assert.equal((await api.post(publication, { version: 1 })).status, 200)
  const original = await getPublic()
  assert.deepEqual(original.welcomeDesign, welcomeDesign)
  assert.doesNotMatch(JSON.stringify(original), /secret|private|docs|mcpServerIds|systemPrompt/)
  const next = { ...welcomeDesign, title: '新一版', cards: [], avatar: { type: 'initial' } }
  const invalid = { ...next, avatar: { type: 'image', data: 'data:image/png;base64,iVBORw0KGgoA' } }
  assert.equal((await api.patch(path, { version: 1, welcomeDesign: invalid })).status, 400)
  assert.equal((await api.patch(path, { version: 1, welcomeDesign: next })).status, 200)
  assert.equal((await api.patch(path, { version: 1, welcomeDesign: null })).status, 409)
  assert.deepEqual((await api.get(path + '?version=1')).body.agent.welcomeDesign, welcomeDesign)
  assert.deepEqual(await getPublic(), original)
  assert.equal((await api.post(publication, { version: 2 }, 'u2')).status, 404)
  assert.equal((await api.post(publication, { version: 2 })).status, 200)
  assert.deepEqual((await getPublic()).welcomeDesign, next)
  assert.deepEqual((await api.get('/v1/agent-market', 'u2')).body.agents[1].welcomeDesign, next)
  assert.equal((await api.patch(path, { version: 2, welcomeDesign: null })).status, 200)
  assert.equal((await api.post(publication, { version: 3 })).status, 200)
  assert.equal((await getPublic()).welcomeDesign, undefined)
  assert.equal((await getPublic()).taskExample, 'legacy')
  await api.del(publication)
  assert.equal((await api.get(view, 'u2')).status, 404)
})

test('迁移历史快照：隔离用户、校验包、复用和并发复核', async () => {
  const welcomeDesign = { icon: 'book', title: '欢迎', subtitle: '', cards: [] }
  const source = await server.agents.create({ username: 'u1', name: '旧版', systemPrompt: '原始提示词', welcomeWords: '你好', welcomeDesign })
  await server.agents.update({ username: 'u1', agentId: source.id, name: '新版', expectedVersion: 1 })
  const roots = [{ kind: 'agent', id: source.id, version: 1 }]
  const post = (op, body) => api.post(`/v1/migrations/${op}`, body, 'u2')
  assert.equal((await post('export', { roots })).status, 400)
  assert.equal((await post('export', { roots: [{ kind: 'connector', id: 'docs' }] })).status, 403)
  const { body: bundle } = await api.post('/v1/migrations/export', { roots })
  assert.equal(bundle.resources[0].data.name, '旧版')
  for (const change of [b => { b.formatVersion++ }, b => { b.resources[0].data.name = '坏包' },
    b => { b.resources.push(b.resources[0]) }, b => { b.resources[0].data.owner = 'u1' }, b => { b.resources[0].dependencies.push('r3') }]) {
    const bad = structuredClone(bundle)
    change(bad)
    assert.equal((await post('preview', { bundle: bad })).status, 400)
  }
  const preview = await post('preview', { bundle })
  assert.equal(preview.body.ready, true)
  assert.deepEqual(await server.agents.list({ username: 'u2' }), [])
  const { body: { results } } = await post('import', { bundle, token: preview.body.token })
  const owner = { username: 'u2', agentId: results[0].target }
  const { content } = await server.agents.get(owner)
  assert.equal(content.version, 1)
  assert.equal(content.welcomeWords, '你好')
  assert.deepEqual(content.welcomeDesign, welcomeDesign)
  assert.equal(content.systemPrompt, '原始提示词')
  const repeat = await post('preview', { bundle })
  assert.equal(repeat.body.items[0].action, 'reuse')
  assert.equal((await post('import', { bundle, token: repeat.body.token })).status, 200)
  assert.equal((await server.agents.list(owner)).length, 1)
  const racing = { ...server.agents, async withMigration(options, write) {
    await server.agents.update({ ...owner, expectedVersion: 1, systemPrompt: '新提示词' })
    return server.agents.withMigration(options, write)
  } }
  await assert.rejects(migrate('import', { bundle, token: repeat.body.token }, { username: 'u2', admin: false, agents: racing }), /已撤销/)
  assert.equal((await post('import', { bundle, token: repeat.body.token })).status, 409)
  const conflict = await post('preview', { bundle })
  assert.equal(conflict.body.ready, false)
  assert.deepEqual(conflict.body.items[0].differences, ['systemPrompt'])
})
test('共享依赖只迁移一次；第二项失败时撤销第一项，重试绑定目标资源', async () => {
  const { agents } = server
  const source = { agents, username: 'u1', runService: { listSkills: () => [{ name: 'builtin', scope: 'platform' }] } }
  const roots = []
  for (const name of ['甲', '乙']) {
    const { id } = await agents.create({ username: 'u1', name, skills: ['builtin'], knowledgeBaseIds: ['old'] })
    roots.push({ kind: 'agent', id })
  }
  const bundle = await migrate('export', { roots }, source)
  assert.deepEqual(bundle.resources.map(r => r.kind), ['skill', 'knowledge', 'agent', 'agent'])
  const ctx = { ...source, username: 'u2' }
  assert.equal((await migrate('preview', { bundle }, ctx)).ready, false)
  const body = { bundle, mappings: { r2: { action: 'reuse', target: 'new' } } }
  body.token = (await migrate('preview', body, ctx)).token
  const failure = { ...agents, create(input) { if (input.name === '乙') throw Error(); return agents.create(input) } }
  await assert.rejects(migrate('import', body, { ...ctx, agents: failure }), /已撤销/)
  assert.deepEqual(await agents.list(ctx), [])
  let available = true
  const changed = { ...agents, create(input) {
    available = false
    return agents.create(input)
  } }
  const changing = { ...ctx, agents: changed, runService: { listSkills: () => available ? ctx.runService.listSkills() : [] } }
  await assert.rejects(migrate('import', body, changing), /已撤销/)
  assert.deepEqual(await agents.list(ctx), [])
  const { results } = await migrate('import', body, ctx)
  for (const { target } of results.slice(2)) {
    const { content } = await agents.get({ username: 'u2', agentId: target })
    assert.deepEqual(content.skills, ['builtin'])
    assert.deepEqual(content.knowledgeBaseIds, ['new'])
  }
})

describe('增删改查', () => {
  test('内嵌状态仅披露访问结果，区分私有、下线、归档与删除', async t => {
    const { id } = (await api.post('/v1/agents', { name: '私有' })).body.agent
    const market = `market_${id}`
    const check = async (agentId, status, user = 'u2') => {
      const result = await api.get(`/v1/agents/access?agentId=${agentId}`, user)
      assert.equal(result.status, 200)
      assert.deepEqual(result.body, { status, requestId: result.body.requestId })
    }
    await check('bad', 'invalid')
    await check(id, 'available', 'u1')
    await check(id, 'private')
    await check(market, 'missing')
    await api.post(`/v1/agents/${id}/publication`, { version: 1 })
    await check(market, 'available')
    await check(id, 'private')
    await api.del(`/v1/agents/${id}/publication`)
    await check(market, 'offline')
    await api.patch(`/v1/agents/${id}`, { version: 1, archived: true })
    await check(id, 'archived', 'u1')
    await check(id, 'private')
    await api.del(`/v1/agents/${id}`)
    await check(id, 'missing')
    await check(market, 'missing')
    t.mock.method(testStorage, 'hasAgentHead', async () => { throw Error('storage unavailable') })
    assert.equal((await api.get(`/v1/agents/access?agentId=${id}`)).status, 500)
  })
  test('建、列、读、删', async () => {
    const created = await api.post('/v1/agents', { name: '问数', systemPrompt: '只读查询' })
    assert.equal(created.status, 201)
    const id = created.body.agent.id
    assert.equal(created.body.agent.version, 1)

    const list = await api.get('/v1/agents')
    assert.equal(list.body.agents.length, 1)
    assert.equal(list.body.agents[0].id, id)
    assert.equal(list.body.agents[0].usageCount, null)
    assert.equal(list.body.presetUsageCount, null)
    assert.equal(list.body.usageHistoryPartial, false)

    const read = await api.get(`/v1/agents/${id}`)
    assert.equal(read.body.agent.systemPrompt, '只读查询')

    const removed = await api.del(`/v1/agents/${id}`)
    assert.equal(removed.status, 200)
    assert.equal((await api.get(`/v1/agents/${id}`)).status, 404)
  })

  test('请求体里的 username 改不到归属', async () => {
    const created = await api.post('/v1/agents', { name: 'x', username: 'u2' })
    const id = created.body.agent.id
    // u1 建的东西，u2 看不见也读不到
    assert.deepEqual((await api.get('/v1/agents', 'u2')).body.agents, [])
    assert.equal((await api.get(`/v1/agents/${id}`, 'u2')).status, 404)
  })

  test('能力关掉时是 404，不是崩掉', async () => {
    const off = await startServer(dataDir, { config: buildConfig(dataDir, { agents: { enabled: false } }) })
    try {
      const offApi = client(off.base)
      assert.equal((await offApi.get('/v1/agents')).status, 404)
    } finally {
      await off.app.close({ timeoutMs: 500 })
    }
  })
})

describe('版本与乐观锁', () => {
  test('起始配置按版本保存，拒绝无效输入且兼容旧快照', async () => {
    const fields = { starterPrompts: ['一', '二', '三', '四', '五'], welcomeWords: '👋'.repeat(200), knowledgeBaseIds: ['kb1'] }
    const created = await api.post('/v1/agents', { name: '助手', ...fields })
    assert.equal(created.status, 201)
    const id = created.body.agent.id
    const url = `/v1/agents/${id}`
    for (const invalid of [{ starterPrompts: [...fields.starterPrompts, '六'] }, { welcomeWords: fields.welcomeWords + '你' }, { starterPrompts: [' '] }, { knowledgeBaseIds: [1] }, { knowledgeBaseIds: 'kb1' }, { welcomeWords: null }]) {
      assert.equal((await api.patch(url, { version: 1, ...invalid })).status, 400)
    }
    const updated = await api.patch(url, { version: 1, name: '助手二' })
    assert.equal(updated.status, 200)
    for (const [key, value] of Object.entries(fields)) assert.deepEqual(updated.body.agent[key], value)
    const empty = { starterPrompts: [], welcomeWords: '', knowledgeBaseIds: [] }
    assert.equal((await api.patch(url, { version: 2, ...empty })).status, 200)
    const latest = (await api.get(url)).body.agent
    const old = (await api.get(`${url}?version=1`)).body.agent
    for (const key of Object.keys(fields)) {
      assert.deepEqual(latest[key], empty[key])
      assert.deepEqual(old[key], fields[key])
    }
    await testStorage.mapFor('agent_versions', 'u1').put(`${id}@1`, { name: '旧快照', version: 1 })
    const legacy = (await api.get(`${url}?version=1`)).body.agent
    for (const key of Object.keys(fields)) assert.deepEqual(legacy[key], empty[key])
  })

  test('card profile limits, version inheritance and list privacy', async () => {
    const domain = '🌱'.repeat(24)
    const tags = ['🌱'.repeat(12), '二', '三', '四', '五']
    const created = await api.post('/v1/agents', {
      name: '助手', domain, tags, starterPrompts: ['first', 'private second'],
      mcpServerIds: ['docs'], systemPrompt: 'private role', knowledgeBaseIds: ['private kb'],
    })
    assert.equal(created.status, 201)
    const url = `/v1/agents/${created.body.agent.id}`
    for (const invalid of [{ domain: domain + '字' }, { domain: null }, { tags: '一' }, { tags: [...tags, '六'] }, { tags: [tags[0] + '字'] }, { tags: [' '] }, { tags: [1] }]) {
      assert.equal((await api.post('/v1/agents', { name: '无效', ...invalid })).status, 400)
      assert.equal((await api.patch(url, { version: 1, ...invalid })).status, 400)
    }
    const update = await api.patch(url, { version: 1, description: 'edited' })
    assert.equal(update.body.agent.domain, domain)
    assert.deepEqual(update.body.agent.tags, tags)
    const [card] = (await api.get('/v1/agents')).body.agents
    assert.deepEqual(card, {
      id: created.body.agent.id, name: '助手', description: 'edited', archived: false,
      createdAt: created.body.agent.createdAt, updatedAt: update.body.agent.updatedAt, currentVersion: 2,
      domain, tags, taskExample: 'first', connectorCount: 1, author: 'u1',
      authorIdentity: { id: 'u1', displayName: '未知用户', avatarUrl: '' }, usageCount: null,
      resources: { connectors: ['Docs'], skills: [], knowledgeBaseIds: ['private kb'] },
    })
    assert.deepEqual((await api.get('/v1/agents', 'u2')).body.agents, [])
    assert.equal((await api.patch(url, { version: 1, tags: [] })).status, 409)
    const cleared = { domain: '', tags: [], starterPrompts: [], mcpServerIds: [] }
    assert.equal((await api.patch(url, { version: 2, ...cleared })).status, 200)
    const [latest] = (await api.get('/v1/agents')).body.agents
    assert.equal(latest.domain, '')
    assert.deepEqual(latest.tags, [])
    assert.equal(latest.taskExample, '')
    assert.equal(latest.connectorCount, 0)
    const old = (await api.get(`${url}?version=1`)).body.agent
    assert.equal(old.domain, domain)
    assert.deepEqual(old.tags, tags)
  })

  test('MCP bindings validate catalog membership and remain versioned', async () => {
    const forged = { name: 'x', username: 'u1', mcpServerIds: ['docs'] }
    assert.equal((await api.post('/v1/agents', forged, 'u2')).status, 400)
    const other = await api.post('/v1/agents', { name: 'other' }, 'u2')
    assert.equal((await api.patch(`/v1/agents/${other.body.agent.id}`, { ...forged, version: 1 }, 'u2')).status, 400)
    for (const mcpServerIds of [null, 'docs', [1], [''], [' docs'], ['docs', 'docs'], ['missing']]) {
      assert.equal((await api.post('/v1/agents', { name: 'x', mcpServerIds })).status, 400)
    }
    const { body, status } = await api.post('/v1/agents', { name: 'x', mcpServerIds: ['docs'] })
    assert.equal(status, 201)
    const url = `/v1/agents/${body.agent.id}`
    assert.equal((await api.patch(url, { version: 1, mcpServerIds: ['missing'] })).status, 400)
    assert.deepEqual((await api.patch(url, { version: 1, name: 'y' })).body.agent.mcpServerIds, ['docs'])
    assert.deepEqual((await api.patch(url, { version: 2, mcpServerIds: [] })).body.agent.mcpServerIds, [])
    assert.deepEqual((await api.get(`${url}?version=1`)).body.agent.mcpServerIds, ['docs'])
  })

  test('PATCH 不带 version 是 400', async () => {
    const created = await api.post('/v1/agents', { name: 'x' })
    const response = await api.patch(`/v1/agents/${created.body.agent.id}`, { systemPrompt: '改' })
    assert.equal(response.status, 400)
  })

  test('版本对不上是 409，并带当前版本号', async () => {
    const created = await api.post('/v1/agents', { name: 'x' })
    const id = created.body.agent.id
    const ok = await api.patch(`/v1/agents/${id}`, { version: 1, systemPrompt: 'A' })
    assert.equal(ok.status, 200)

    const stale = await api.patch(`/v1/agents/${id}`, { version: 1, systemPrompt: 'B' })
    assert.equal(stale.status, 409)
    assert.equal(stale.body.details.currentVersion, 2)

    // 冲突那次没有改坏内容
    assert.equal((await api.get(`/v1/agents/${id}`)).body.agent.systemPrompt, 'A')
  })

  test('旧版本能按 version 读回，只读', async () => {
    const created = await api.post('/v1/agents', { name: 'x', systemPrompt: '第一版' })
    const id = created.body.agent.id
    await api.patch(`/v1/agents/${id}`, { version: 1, systemPrompt: '第二版' })

    const old = await api.get(`/v1/agents/${id}?version=1`)
    assert.equal(old.body.agent.systemPrompt, '第一版')
    assert.equal(old.body.agent.version, 1)
    assert.equal(old.body.agent.currentVersion, 2)
  })
})

describe('会话绑定 agent', () => {
  /**
   * 会话得先存在，否则 PATCH 会先撞上"会话不存在"的 404 ——
   * 那样这条用例即使通过，验的也是另一件事。
   */
  async function makeSession(key = 's1') {
    await server.store.save({
      username: 'u1', sessionKey: key, sessionId: 'sid', jsonl: '', entryCount: 0, title: '会话',
    })
  }

  test('绑到不存在的 agent 上被拦住', async () => {
    await makeSession()
    const response = await api.patch('/v1/sessions/s1', { agentId: 'a_nope' })
    assert.equal(response.status, 404)
    assert.match(response.body.message, /agent 不存在/)
  })

  test('绑定之后钉住当时那一版', async () => {
    await makeSession()
    const created = await api.post('/v1/agents', { name: '问数' })
    const id = created.body.agent.id
    // 再存一版，让 currentVersion 走到 2
    await api.patch(`/v1/agents/${id}`, { version: 1, systemPrompt: '改过一次' })

    const bound = await api.patch('/v1/sessions/s1', { agentId: id })
    assert.equal(bound.status, 200)
    assert.equal(bound.body.session.agentId, id)
    // 钉的是**当时那一版**，不是"永远跟着 currentVersion 跑"
    assert.equal(bound.body.session.agentVersion, 2)
  })

  test('会话详情把绑定回给前端 —— 打开会话时要靠它同步选择器', async () => {
    await makeSession()
    const created = await api.post('/v1/agents', { name: '问数' })
    const id = created.body.agent.id
    await api.patch('/v1/sessions/s1', { agentId: id })

    const detail = await api.get('/v1/sessions/s1')
    assert.equal(detail.body.agentId, id)
    assert.equal(detail.body.agentVersion, 1)
  })

  test('解绑回通用 agent', async () => {
    await makeSession()
    const created = await api.post('/v1/agents', { name: 'x' })
    const id = created.body.agent.id
    await api.patch('/v1/sessions/s1', { agentId: id })

    const unbound = await api.patch('/v1/sessions/s1', { agentId: '' })
    assert.equal(unbound.status, 200)
    assert.equal(unbound.body.session.agentId, '')
    assert.equal(unbound.body.session.agentVersion, 0)
  })
})
