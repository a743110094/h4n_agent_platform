/**
 * 集成定向回归：真实本地 `GET /v1/models`（含 refresh=1）响应 × 集成后的前端选型逻辑。
 *
 * 后端是真正的 createServer + 开关 broker + db 模型清单 + 分组权限，前端是
 * web/src/stores 的实际 loadModels / send / compactCurrentSession / resolveModelForAction，
 * 中间只把相对地址解析到本地随机端口。不访问外网，也不使用真实凭据。
 *
 * 校验契约：顶层 faux:boolean、fauxModelId:string|null 和 models 来自同一次 access 快照；
 * 真实/假模式转换、无明确选择绝不误投、权限收回阻止、以及未指定模型的压缩保持不传 model。
 */
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { createServer } from '../src/http/server.js'
import { createRunService } from '../src/agent/run-service.js'
import { createSwitchableBroker, createLazyFauxBroker, createDbBroker } from '../src/credentials/broker.js'
import { createModelStore } from '../src/models/model-store.js'
import { createGroupStore } from '../src/identity/group-store.js'
import { createUserStore } from '../src/identity/user-store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent } }

function installBrowser() {
  const cells = new Map()
  globalThis.localStorage = {
    getItem: (key) => (cells.has(key) ? cells.get(key) : null),
    setItem: (key, value) => cells.set(key, String(value)),
    removeItem: (key) => cells.delete(key),
    clear: () => cells.clear(),
  }
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement: () => ({ content: {}, setAttribute() {}, innerHTML: '' }),
  }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.location = { pathname: '/', search: '', hash: '', origin: 'http://127.0.0.1:0' }
  globalThis.history = { pushState() {}, replaceState() {} }
  return cells
}

const cells = installBrowser()
const app = await import('../web/src/stores/app.js')
const { state, loadModels, setModel, send, compactCurrentSession, refreshModelAccess, explicitModelId } = app

const nativeFetch = globalThis.fetch
let activeBase = ''
const calls = []
let refreshGate = null
globalThis.fetch = async (url, init = {}) => {
  const raw = String(url)
  const method = init.method || 'GET'
  let body = undefined
  if (init.body) {
    try { body = JSON.parse(init.body) } catch { body = init.body }
  }
  calls.push({ method, path: raw, body })
  if (refreshGate && raw.startsWith('/v1/models?refresh=1')) {
    const gate = refreshGate
    refreshGate = null
    gate.started()
    await gate.promise
  }
  const target = raw.startsWith('/') ? `${activeBase}${raw}` : raw
  return nativeFetch(target, init)
}

function gateModelsRefresh() {
  let start, release
  const started = new Promise((resolve) => { start = resolve })
  const promise = new Promise((resolve) => { release = resolve })
  refreshGate = { started: start, promise }
  return { started, release }
}

/** 真实模型上游网关：只在本机，记录每次上游调用并回 SSE。 */
function startGateway() {
  const seen = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      let body = null
      try { body = JSON.parse(raw) } catch { body = null }
      seen.push({ url: req.url, body })
      const text = `真实模型回复:${seen.length}`
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop', index: 0 }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  return { server, seen }
}

function compactionSession(key) {
  const line = (obj) => `${JSON.stringify(obj)}\n`
  return line({ type: 'session', version: 3, id: `sess-${key}`, timestamp: '2026-01-01T00:00:00.000Z', cwd: '/w' })
    + line({ type: 'message', id: 'e1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: `第一问${'很长的内容'.repeat(10)}` } })
    + line({ type: 'message', id: 'e2', parentId: 'e1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: `第一答${'很长的内容'.repeat(10)}` }], model: 'real-a', stopReason: 'stop' } })
    + line({ type: 'message', id: 'e3', parentId: 'e2', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'user', content: '第二问' } })
    + line({ type: 'message', id: 'e4', parentId: 'e3', timestamp: '2026-01-01T00:00:03.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '第二答' }], model: 'real-a', stopReason: 'stop' } })
}

function buildConfig() {
  return {
    auth: { mode: 'dev', password: {} },
    llm: { mode: 'db', faux: false, configSecret: '', retry: { enabled: false }, compaction: { enabled: true, reserveTokens: 1, keepRecentTokens: 1 } },
    sandbox: { mode: 'none' },
    limits: { bodyLimitBytes: 256 * 1024, chatBodyLimitBytes: 1024 * 1024, maxConcurrentRuns: 8, maxRunsPerUser: 8, runTimeoutMs: 30000 },
    cron: { enabled: false, scheduler: false, credentialMode: 'none' },
    memory: { enabled: false }, projects: { enabled: false }, agents: { enabled: false },
    artifacts: { enabled: false, allowedOrigins: [] }, devConsole: false, webUi: false,
    sessions: { autoTitle: false },
    skills: { dirs: [], libsDir: '' },
  }
}

function resetFrontendState(username = 'bob') {
  cells.clear()
  cells.set('ap.devUsername', username)
  refreshGate = null
  Object.assign(state, {
    features: { memory: false, runResume: false, artifacts: false, projects: false, accounts: false, cron: false },
    health: null,
    models: [], modelId: '', modelMode: '', modelNeedsReselect: false,
    user: { username }, account: { username }, needLogin: false,
    projectId: '', agentId: '', banner: '',
    live: null, compacting: false, pendingNew: false, loadingSession: false,
    activeKey: 's1', sessions: [], turns: [],
    draft: '', attachments: [], composerContext: null, composerError: '',
    view: 'chat',
  })
}

async function rawJson(base, path, { method = 'GET', username = 'bob', body } = {}) {
  const res = await nativeFetch(`${base}${path}`, {
    method,
    headers: { 'X-Username': username, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { status: res.status, json, text }
}

const posts = (path) => calls.filter((call) => call.method === 'POST' && call.path === path)
const getModelsCalls = () => calls.filter((call) => call.path.startsWith('/v1/models'))

describe('真实本地 /v1/models HTTP × 前端模型选择集成', () => {
  let gateway
  let gatewayUrl
  let config
  let storage
  let users
  let groups
  let models
  let vip
  let broker
  let store
  let appServer
  let base

  before(async () => {
    gateway = startGateway()
    await new Promise((resolve) => gateway.server.listen(0, '127.0.0.1', resolve))
    gatewayUrl = `http://127.0.0.1:${gateway.server.address().port}/v1`

    config = buildConfig()
    storage = createMemoryStorage()
    groups = createGroupStore({ storage, logger: silent })
    models = createModelStore({ config, storage, logger: silent })
    users = createUserStore({ config, storage, groups, logger: silent })

    vip = await groups.create({ name: '内部' })
    await users.create({ username: 'alice', password: 'password123', groupId: '' })
    await users.create({ username: 'bob', password: 'password123', groupId: vip.id })

    await models.create({
      name: 'Real A', model: 'real-a', baseUrl: gatewayUrl,
      key: 'sk-live-real-secret-a-123456', sort: 1, groups: [],
    })
    await models.create({
      name: 'Real B', model: 'real-b', baseUrl: gatewayUrl,
      key: 'sk-live-real-secret-b-654321', sort: 2, groups: [vip.id],
    })

    const real = createDbBroker({ modelStore: models, users, logger: silent })
    broker = createSwitchableBroker({ config, real, faux: createLazyFauxBroker() })

    store = createMemorySessionStore()
    for (const key of ['s1', 'compact-faux']) {
      await store.save({
        username: 'bob', sessionKey: key, sessionId: `sess-${key}`,
        entryCount: 4, title: '会话', jsonl: compactionSession(key),
      })
    }

    const runService = createRunService({
      config, logger: silent, store, sandbox: { mode: 'none' }, broker, metrics: { recordRun() {} },
    })
    appServer = createServer({
      config, logger: silent,
      identity: { resolve: async (req) => ({ username: req.headers['x-username'] || 'alice', credential: '', credentialSource: 'test' }) },
      broker, runService, store, users, groups, modelStore: models, metrics: { snapshot: () => ({}) },
    })
    await appServer.listen(0)
    base = `http://127.0.0.1:${appServer.server.address().port}`
    activeBase = base
  })

  after(async () => {
    globalThis.fetch = nativeFetch
    await new Promise((resolve) => gateway.server.close(resolve))
    await appServer.close({ timeoutMs: 500 })
  })

  beforeEach(() => {
    config.llm.faux = false
    gateway.seen.length = 0
    calls.length = 0
    activeBase = base
  })

  test('正常与 refresh=1：顶层 faux/fauxModelId 与清单一致，前端真实模式按响应选型且不读 /healthz', async () => {
    resetFrontendState('bob')

    const normal = await rawJson(base, '/v1/models', { username: 'bob' })
    assert.equal(normal.status, 200)
    assert.equal(normal.json.faux, false)
    assert.equal(normal.json.fauxModelId, null)
    assert.deepEqual(normal.json.models.map((m) => m.id), ['real-a', 'real-b'])
    assert.ok(!normal.text.includes('sk-live-real-secret'), '不能泄露真实 key')

    const refreshed = await rawJson(base, '/v1/models?refresh=1', { username: 'bob' })
    assert.equal(refreshed.status, 200)
    assert.equal(refreshed.json.faux, false)
    assert.equal(refreshed.json.fauxModelId, null)
    assert.deepEqual(refreshed.json.models.map((m) => m.id), ['real-a', 'real-b'])

    assert.equal(await loadModels(), true)
    assert.equal(state.modelMode, 'real')
    assert.equal(state.modelId, 'real-a', '真模式未明确选择时默认清单第一个')
    assert.equal(calls.some((call) => call.path === '/healthz'), false, '前端不拼 /healthz')
    assert.equal(getModelsCalls().length, 1)

    setModel('real-b')
    calls.length = 0
    const refreshedAccess = await refreshModelAccess()
    assert.deepEqual(refreshedAccess, { ok: true, mode: 'real' })
    assert.deepEqual(getModelsCalls().map((call) => call.path), ['/v1/models?refresh=1'])
    assert.equal(state.modelId, 'real-b')
  })

  test('真→假→真：假模式用 fauxModelId，明确选择保存在本页并在切回后恢复，真实请求确实打到上游', async () => {
    resetFrontendState('bob')
    // 旧全局值不是明确选择，不能被继承
    cells.set('ap.model', 'real-b')
    assert.equal(await loadModels(), true)
    assert.equal(explicitModelId(), '', '旧 ap.model 不能当成本页明确选择')
    assert.equal(state.modelId, 'real-a')
    setModel('real-b')
    assert.equal(explicitModelId(), 'real-b', '本页 setModel 才是明确选择')
    assert.equal(state.modelId, 'real-b')

    config.llm.faux = true
    calls.length = 0
    state.draft = '假模型这一轮'
    await send()
    assert.equal(getModelsCalls().length, 1)
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'ap-dev')
    assert.equal(gateway.seen.length, 0, '假模式不能触发真实上游')
    assert.equal(explicitModelId(), 'real-b', '假模式保留用户明确选过的真实模型')
    assert.equal(state.modelMode, 'faux')

    config.llm.faux = false
    calls.length = 0
    state.draft = '切回真实这一轮'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'real-b')
    assert.equal(explicitModelId(), 'real-b')
    assert.equal(state.modelMode, 'real')
    assert.equal(state.modelId, 'real-b')
    assert.equal(gateway.seen.length, 1, '真实模式的正文真的调用了真实上游')
    assert.equal(gateway.seen[0].body.model, 'real-b')
  })

  test('假→真且从未明确选择：阻止发送并要求重选，绝不静默投第一个真实模型', async () => {
    resetFrontendState('bob')
    assert.equal(await loadModels(), true)
    assert.equal(state.modelId, 'real-a', '未选择时显示默认第一个，但不算明确选择')
    assert.equal(cells.has('ap.model'), false)

    config.llm.faux = true
    calls.length = 0
    state.draft = '假模型聊天'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'ap-dev')

    config.llm.faux = false
    calls.length = 0
    state.draft = '不能自动投默认'
    await send()
    assert.deepEqual(getModelsCalls().map((call) => call.path), ['/v1/models?refresh=1'])
    assert.equal(posts('/v1/chat/stream').length, 0, '无明确选择必须阻止，不能发真实请求')
    assert.equal(state.modelId, '')
    assert.equal(state.modelNeedsReselect, true)
    assert.equal(cells.has('ap.model'), false)
    assert.equal(gateway.seen.length, 0)
    assert.match(state.banner, /重新选择|没有明确选择/)

    // 重新选择之后才可继续
    setModel('real-a')
    calls.length = 0
    state.draft = '重选后发送'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'real-a')
    assert.equal(gateway.seen.length, 1)
  })

  test('权限收回：前端刷新后阻止聊天与压缩；绕过前端直发过时/无权模型也由后端 400 拒绝', async () => {
    resetFrontendState('bob')
    assert.equal(await loadModels(), true)
    setModel('real-b')
    assert.equal(explicitModelId(), 'real-b')
    assert.equal(state.modelId, 'real-b')

    // 收回 vip 分组，bob 现在只能看到 real-a
    await users.setGroup({ username: 'bob', groupId: '' })
    try {
      calls.length = 0
      state.draft = '失权后聊天'
      await send()
      assert.deepEqual(getModelsCalls().map((call) => call.path), ['/v1/models?refresh=1'])
      assert.equal(posts('/v1/chat/stream').length, 0)
      assert.equal(state.modelId, '')
      assert.equal(state.modelNeedsReselect, true)
      assert.match(state.banner, /重新选择|失权/)
      assert.equal(gateway.seen.length, 0)

      calls.length = 0
      state.activeKey = 'compact-faux'
      state.pendingNew = false
      await compactCurrentSession()
      assert.equal(posts('/v1/compact').length, 0, '失权后显式压缩也不能绕过')
      assert.equal(state.compacting, false)
      assert.equal(gateway.seen.length, 0)

      // 绕过前端直接携带过时模型：后端仍必须 400，不静默改投默认
      const directChat = await rawJson(base, '/v1/chat/stream', {
        method: 'POST', username: 'bob', body: { prompt: 'hi', model: 'real-b' },
      })
      assert.equal(directChat.status, 400)
      assert.match(directChat.text, /不在你可用的清单里/)
      const directCompact = await rawJson(base, '/v1/compact', {
        method: 'POST', username: 'bob', body: { sessionKey: 'compact-faux', model: 'real-b' },
      })
      assert.equal(directCompact.status, 400)
      assert.match(directCompact.text, /不在你可用的清单里/)
      assert.equal(gateway.seen.length, 0)
    } finally {
      await users.setGroup({ username: 'bob', groupId: vip.id })
    }
  })

  test('未指定模型的压缩保持原语义：先刷新 /v1/models?refresh=1，POST /v1/compact 不带 model，真/假模式都由服务端默认路由成功', async () => {
    resetFrontendState('bob')
    assert.equal(await loadModels(), true)
    assert.equal(cells.has('ap.model'), false)

    // 真模式：未指定模型不传 model，服务端按当前清单默认模型调用真实上游
    calls.length = 0
    state.activeKey = 's1'
    state.pendingNew = false
    assert.equal(await compactCurrentSession(), true)
    assert.deepEqual(getModelsCalls().map((call) => call.path), ['/v1/models?refresh=1'])
    assert.equal(posts('/v1/compact').length, 1)
    assert.equal('model' in posts('/v1/compact')[0].body, false, '未明确选择时不传 model')
    assert.equal(posts('/v1/compact')[0].body.sessionKey, 's1')
    assert.ok(gateway.seen.length >= 1, '真模式未指定模型压缩确实调用当前默认模型')
    assert.equal(gateway.seen[0].body.model, 'real-a')
    const realCalls = gateway.seen.length

    // 假模式：同样不传 model，由服务端当前路由选择假模型，且不触发真实上游
    config.llm.faux = true
    calls.length = 0
    state.activeKey = 'compact-faux'
    assert.equal(await compactCurrentSession(), true)
    assert.deepEqual(getModelsCalls().map((call) => call.path), ['/v1/models?refresh=1'])
    assert.equal(posts('/v1/compact').length, 1)
    assert.equal('model' in posts('/v1/compact')[0].body, false, '未明确选择时不传 model')
    assert.equal(gateway.seen.length, realCalls, '假模式压缩不能触发真实上游')
  })

  test('旧 ap.model 不是本页明确选择：假转真未明确选择时聊天与压缩都不触发真实请求', async () => {
    resetFrontendState('bob')
    cells.set('ap.model', 'real-b')
    assert.equal(await loadModels(), true)
    assert.equal(explicitModelId(), '', '旧全局值不能当成本页明确选择')
    assert.equal(state.modelId, 'real-a')

    config.llm.faux = true
    calls.length = 0
    state.draft = '假模型这一轮'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'ap-dev')
    assert.equal(gateway.seen.length, 0)

    config.llm.faux = false
    calls.length = 0
    state.draft = '旧键不能恢复真实请求'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 0, '假转真无明确选择不能触发真实聊天')
    assert.equal(state.modelId, '')
    assert.equal(state.modelNeedsReselect, true)
    assert.equal(state.draft, '旧键不能恢复真实请求')
    assert.match(state.banner, /重新选择|没有明确选择/)
    assert.equal(gateway.seen.length, 0)
    assert.equal(explicitModelId(), '')

    calls.length = 0
    assert.equal(await compactCurrentSession(), false)
    assert.equal(posts('/v1/compact').length, 0, '假转真无明确选择不能触发真实压缩')
    assert.equal(state.compacting, false)
    assert.equal(gateway.seen.length, 0)
  })

  test('共享存储换号：刷新前和 /v1/models 等待期间聊天、压缩都取消，草稿与附件保留', async () => {
    const makeAttachment = () => ({ id: 'att-a', name: 'a.txt', kind: 'document', size: 3, text: 'aaa' })
    for (const action of ['chat', 'compact']) {
      for (const delayed of [false, true]) {
        resetFrontendState('bob')
        assert.equal(await loadModels(), true)
        setModel('real-b')
        calls.length = 0
        const file = makeAttachment()
        state.draft = '只属于 bob'
        state.attachments = [file]
        state.activeKey = delayed && action === 'compact' ? 'compact-faux' : 's1'
        state.pendingNew = false

        const gate = delayed ? gateModelsRefresh() : null
        if (!delayed) cells.set('ap.devUsername', 'alice')
        const pending = action === 'chat' ? send() : compactCurrentSession()
        if (delayed) {
          await gate.started
          cells.set('ap.devUsername', 'alice')
          gate.release()
        }
        const result = await pending
        if (action === 'compact') assert.equal(result, false)
        assert.equal(posts('/v1/chat/stream').length, 0, `${action}/${delayed}: 取消聊天请求`)
        assert.equal(posts('/v1/compact').length, 0, `${action}/${delayed}: 取消压缩请求`)
        assert.equal(state.draft, '只属于 bob', `${action}/${delayed}: 草稿保留`)
        assert.deepEqual(state.attachments, [file], `${action}/${delayed}: 附件保留`)
        assert.equal(state.compacting, false)
        assert.equal(gateway.seen.length, 0)
        if (delayed) {
          assert.deepEqual(getModelsCalls().map((call) => call.path), ['/v1/models?refresh=1'])
        } else {
          assert.equal(getModelsCalls().length, 0, `${action}: 刷新前换号直接取消，不发 /v1/models`)
        }
      }
    }
  })

  test('跨账号不继承明确选择；同账号另一页改旧全局键不影响本页选择', async () => {
    resetFrontendState('bob')
    assert.equal(await loadModels(), true)
    setModel('real-b')
    assert.equal(explicitModelId(), 'real-b')

    // 同账号另一页只可能改共享存储里的旧全局键；本页明确选择不能被它覆盖
    cells.set('ap.model', 'real-a')
    calls.length = 0
    state.draft = '同账号本页'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'real-b')
    assert.equal(explicitModelId(), 'real-b')
    assert.equal(gateway.seen.length, 1)
    assert.equal(gateway.seen[0].body.model, 'real-b')

    // 跨账号：共享存储里即便留着 bob 的旧值，alice 的新页面也不继承
    resetFrontendState('alice')
    cells.set('ap.model', 'real-b')
    assert.equal(await loadModels(), true)
    assert.deepEqual(state.models.map((model) => model.id), ['real-a'])
    assert.equal(explicitModelId(), '')
    assert.equal(state.modelId, 'real-a')

    config.llm.faux = true
    calls.length = 0
    state.draft = 'alice 假模式'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 1)
    assert.equal(posts('/v1/chat/stream')[0].body.model, 'ap-dev')

    config.llm.faux = false
    calls.length = 0
    state.draft = 'alice 切回真实不能继承'
    await send()
    assert.equal(posts('/v1/chat/stream').length, 0)
    assert.equal(state.modelId, '')
    assert.equal(state.modelNeedsReselect, true)
    assert.equal(explicitModelId(), '')
    assert.match(state.banner, /重新选择|没有明确选择/)
    assert.equal(gateway.seen.length, 1, 'alice 的假转真阻止请求不能再触发真实上游')
  })
})
