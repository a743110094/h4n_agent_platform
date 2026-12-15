/**
 * 假模型运行期开关的**实际分发**回归。
 *
 * 这里不只看模型 ID：真假模型各自走自己的 provider/api；关掉开关之后真实模型必须
 * 回到真实上游，不能因为假 provider 当初占了 openai-completions 的全局注册表而
 * 继续返回假文本；并发与切换时在途请求保持各自启动时的路由，不被后来切换污染；
 * 等待 buildContext 期间切换时标题判断与实际取凭据共用同一次路由快照；旧页面的
 * 过时模型 ID 在聊天与显式压缩上被 400 拒绝，未指定模型压缩保持原语义，权限/未知
 * 模型拒绝且绝不静默改投。
 *
 * 所有真实模型请求都打到本进程内的假 OpenAI 网关，不访问外网、不用真实凭据。
 */
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { createSwitchableBroker, createLazyFauxBroker } from '../src/credentials/broker.js'
import { createRunService } from '../src/agent/run-service.js'
import { createServer } from '../src/http/server.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent } }

function startGateway() {
  const seen = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      let body = null
      try { body = JSON.parse(raw) } catch { body = { __unparsed: raw } }
      seen.push(body)
      const title = (body?.messages || []).some((m) => JSON.stringify(m.content || '').includes('只输出标题'))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const text = title ? '真实标题' : `真实模型回复:${seen.length}`
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop', index: 0 }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  return { server, seen }
}

describe('假模型真假分发与切换', () => {
  let gateway
  let baseUrl

  before(async () => {
    gateway = startGateway()
    await new Promise((resolve) => gateway.server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${gateway.server.address().port}/v1`
  })
  after(() => new Promise((resolve) => gateway.server.close(resolve)))
  beforeEach(() => { gateway.seen.length = 0 })

  function makeService(extraConfig = {}) {
    const config = {
      llm: { faux: false, mode: 'db', retry: { enabled: false } },
      limits: { maxConcurrentRuns: 8, maxRunsPerUser: 8, runTimeoutMs: 30000 },
      skills: { dirs: [], libsDir: '' },
      sandbox: { mode: 'none' },
      sessions: { autoTitle: false },
      memory: { enabled: false },
      projects: { enabled: false },
      ...extraConfig,
    }
    const store = createMemorySessionStore()
    const real = {
      getLlmAccess: async () => ({
        models: [
          { model: 'real-a', server: baseUrl, key: 'k' },
          { model: 'real-b', server: baseUrl, key: 'k' },
        ],
        apiKey: 'k',
      }),
      invalidate() {},
    }
    const broker = createSwitchableBroker({ config, real, faux: createLazyFauxBroker() })
    const frames = []
    const svc = createRunService({
      config, logger: silent, store, sandbox: { mode: 'none' }, broker,
      metrics: { recordRun() {} },
    })
    const run = async (overrides = {}) => {
      frames.length = 0
      return svc.execute({
        subject: { username: 'u1', credential: '' },
        sessionKey: 'main', prompt: '你好', modelId: 'real-a',
        onFrame: (type, data) => frames.push({ type, data }),
        ...overrides,
      })
    }
    return { config, store, svc, run, frames }
  }

  test('真→假→真：真实请求真的到了上游，假模型不发外部请求', async () => {
    const { config, run } = makeService()
    const first = await run({ sessionKey: 'r1', prompt: '真1' })
    assert.equal(first.finalText, '真实模型回复:1')
    assert.equal(gateway.seen.length, 1)
    assert.equal(gateway.seen[0].model, 'real-a')

    config.llm.faux = true
    const fake = await run({ sessionKey: 'f1', prompt: '假1', modelId: 'ap-dev' })
    assert.match(fake.finalText, /管理台打开了假模型开关/)
    assert.equal(gateway.seen.length, 1, '假模型绝不能触发真实上游请求')

    config.llm.faux = false
    const third = await run({ sessionKey: 'r2', prompt: '真2' })
    assert.equal(third.finalText, '真实模型回复:2')
    assert.equal(gateway.seen.length, 2)
    assert.equal(gateway.seen[1].model, 'real-a')
    assert.match(JSON.stringify(gateway.seen[1].messages), /真2/)
  })

  test('并发真假请求互不污染，切换时已有在途请求按启动快照跑完', async () => {
    let releaseReal
    const gate = new Promise((resolve) => { releaseReal = resolve })
    const origSeen = gateway.seen.length
    // 用一个慢网关确认在途真实请求在切到假模型后仍走真实上游
    const slow = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', async () => {
        let body = null
        try { body = JSON.parse(raw) } catch { body = {} }
        gateway.seen.push(body)
        await gate
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: {"choices":[{"delta":{"content":"SLOW_REAL"},"index":0}]}\n\n')
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}]}\n\n')
        res.write('data: [DONE]\n\n')
        res.end()
      })
    })
    await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve))
    const slowUrl = `http://127.0.0.1:${slow.address().port}/v1`
    const config2 = {
      llm: { faux: false, mode: 'db', retry: { enabled: false } },
      limits: { maxConcurrentRuns: 8, maxRunsPerUser: 8, runTimeoutMs: 30000 },
      skills: { dirs: [], libsDir: '' }, sandbox: { mode: 'none' },
      sessions: { autoTitle: false }, memory: { enabled: false }, projects: { enabled: false },
    }
    const broker = createSwitchableBroker({
      config: config2,
      real: { getLlmAccess: async () => ({ models: [{ model: 'real-a', server: slowUrl, key: 'k' }], apiKey: 'k' }), invalidate() {} },
      faux: createLazyFauxBroker(),
    })
    const svc = createRunService({ config: config2, logger: silent, store: createMemorySessionStore(), sandbox: { mode: 'none' }, broker, metrics: { recordRun() {} } })
    const inFlight = svc.execute({ subject: { username: 'u', credential: '' }, sessionKey: 'a', prompt: '慢', modelId: 'real-a' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    config2.llm.faux = true
    const fake = await svc.execute({ subject: { username: 'u', credential: '' }, sessionKey: 'b', prompt: '假', modelId: 'ap-dev' })
    assert.match(fake.finalText, /管理台打开了假模型开关/)
    releaseReal()
    const real = await inFlight
    assert.equal(real.finalText, 'SLOW_REAL')
    assert.equal(gateway.seen.length - origSeen, 1)
    await new Promise((resolve) => slow.close(resolve))
  })

  test('等待 buildContext 时真→假：本轮取到假凭据，标题判断也用同一快照，不触发真实标题', async () => {
    const { config, store, svc, frames } = makeService({ sessions: { autoTitle: true } })
    // 请求在真实模式启动，buildContext 等待期间切到假模型：
    // 取凭据发生在 buildContext 之后，因此本轮实际是假路由；标题必须按同一路由跳过，
    // 不能因为 run 启动时的旧 policy 认为"不是假模型"而发出真实标题调用。
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const origLoad = store.load.bind(store)
    store.load = async (q) => { await gate; return origLoad(q) }
    const pending = svc.execute({
      subject: { username: 'u1', credential: '' }, sessionKey: 'ctx1', prompt: '标题测试问题',
      onFrame: (type, data) => frames.push({ type, data }),
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    config.llm.faux = true
    release()
    const result = await pending
    assert.match(result.finalText, /管理台打开了假模型开关/)
    assert.equal(gateway.seen.length, 0, '本轮是假路由，绝不触发真实标题请求')
    const final = frames.find((f) => f.type === 'final')
    assert.equal(final.data.title, '')
  })

  test('等待 buildContext 时假→真：本轮取到真实凭据，标题判断也用同一快照，走真实模型', async () => {
    const { config, store, svc, frames } = makeService({ sessions: { autoTitle: true } })
    config.llm.faux = true
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const origLoad = store.load.bind(store)
    store.load = async (q) => { await gate; return origLoad(q) }
    const pending = svc.execute({
      subject: { username: 'u1', credential: '' }, sessionKey: 'ctx2', prompt: '真实标题问题',
      onFrame: (type, data) => frames.push({ type, data }),
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    config.llm.faux = false
    release()
    const result = await pending
    assert.match(result.finalText, /^真实模型回复:[12]$/)
    assert.equal(gateway.seen.length, 2, '一次正文 + 一次真实标题')
    const titleReq = gateway.seen.find((b) => JSON.stringify(b.messages || []).includes('只输出标题'))
    assert.ok(titleReq, '真实路由的标题请求必须真的发到真实上游')
    assert.equal(frames.some((f) => f.type === 'final' && f.data.title === '真实标题'), true)
  })
})

function buildHttpConfig() {
  return {
    auth: { mode: 'dev', password: {} },
    llm: { mode: 'db', faux: false, retry: { enabled: false }, compaction: { enabled: true, reserveTokens: 1, keepRecentTokens: 1 } },
    sandbox: { mode: 'none' },
    limits: { bodyLimitBytes: 256 * 1024, chatBodyLimitBytes: 1024 * 1024, maxConcurrentRuns: 8, maxRunsPerUser: 8, runTimeoutMs: 30000 },
    cron: { enabled: false, scheduler: false, credentialMode: 'none' },
    memory: { enabled: false }, projects: { enabled: false }, agents: { enabled: false },
    artifacts: { enabled: false, allowedOrigins: [] }, devConsole: false, webUi: false,
    sessions: { autoTitle: false },
  }
}

function client(base) {
  return async (method, path, { body } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'X-Username': 'u1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await res.text()
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
    return { status: res.status, body: parsed, text }
  }
}

describe('旧页面过时模型 ID 与权限（实际 HTTP 分发）', () => {
  let compileService
  before(async () => {
    const gateway = startGateway()
    await new Promise((resolve) => gateway.server.listen(0, '127.0.0.1', resolve))
    compileService = { gateway, baseUrl: `http://127.0.0.1:${gateway.server.address().port}/v1` }
  })
  after(() => new Promise((resolve) => compileService.gateway.server.close(resolve)))
  beforeEach(() => { compileService.gateway.seen.length = 0 })

  async function startService(allowedModels) {
    const config = buildHttpConfig()
    const store = createMemorySessionStore()
    // 预先放入可压缩会话：每个场景一条独立会话，避免 "Already compacted"
    const seed = (sessionKey) => store.save({
      username: 'u1', sessionKey, sessionId: `sess-${sessionKey}`, entryCount: 4, title: '会话',
      jsonl: [
        JSON.stringify({ type: 'session', version: 3, id: `sess-${sessionKey}`, timestamp: '2026-01-01T00:00:00.000Z', cwd: '/w' }),
        JSON.stringify({ type: 'message', id: 'e1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: '第一问' + '很长的内容'.repeat(50) } }),
        JSON.stringify({ type: 'message', id: 'e2', parentId: 'e1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '第一答' + '很长的内容'.repeat(50) }], model: 'real-a', stopReason: 'stop' } }),
        JSON.stringify({ type: 'message', id: 'e3', parentId: 'e2', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'user', content: '第二问' } }),
        JSON.stringify({ type: 'message', id: 'e4', parentId: 'e3', timestamp: '2026-01-01T00:00:03.000Z', message: { role: 'assistant', content: [{ type: 'text', text: '第二答' }], model: 'real-a', stopReason: 'stop' } }),
      ].join('\n') + '\n',
    })
    for (const key of ['main', 'faux-main', 'real-main', 'empty-main']) await seed(key)
    const real = {
      getLlmAccess: async () => ({ models: allowedModels(compileService.baseUrl), apiKey: 'k' }),
      invalidate() {},
    }
    const broker = createSwitchableBroker({ config, real, faux: createLazyFauxBroker() })
    const runService = createRunService({ config, logger: silent, store, sandbox: { mode: 'none' }, broker, metrics: { recordRun() {} } })
    const app = createServer({
      config, logger: silent,
      identity: { resolve: async (req) => ({ username: req.headers['x-username'] || 'u1', credential: '' }) },
      broker, runService, store, metrics: { snapshot: () => ({}) },
    })
    await app.listen(0)
    const base = `http://127.0.0.1:${app.server.address().port}`
    return { app, base, config, call: client(base), gateway: compileService.gateway }
  }

  const twoModels = (baseUrl) => [
    { model: 'real-a', server: baseUrl, key: 'k' },
    { model: 'real-b', server: baseUrl, key: 'k' },
  ]

  test('真→假→真：聊天与显式压缩处理过时模型，未指定模型压缩仍成功', async () => {
    const srv = await startService(twoModels)
    try {
      // 假模式：旧页面带着 real-a 指定模型应被 400，不含糊改投假模型
      srv.config.llm.faux = true
      const staleChat = await srv.call('POST', '/v1/chat/stream', { body: { prompt: 'hi', model: 'real-a' } })
      assert.equal(staleChat.status, 400)
      assert.match(staleChat.text, /不在你可用的清单里/)
      assert.equal(srv.gateway.seen.length, 0)

      const staleCompact = await srv.call('POST', '/v1/compact', { body: { sessionKey: 'main', model: 'real-a' } })
      assert.equal(staleCompact.status, 400)
      assert.match(staleCompact.text, /不在你可用的清单里/)
      assert.equal(srv.gateway.seen.length, 0)

      // 未指定模型的压缩保持成功，走当前假模型（两次压缩用独立会话，避免 "Already compacted"）
      const fakeAuto = await srv.call('POST', '/v1/compact', { body: { sessionKey: 'faux-main' } })
      assert.equal(fakeAuto.status, 200)
      // 会话在假模式下可压缩（假模型写摘要成功）；再验证真模式未指定模型

      // 假模式返回假文本（不含 real 网关输出）
      srv.config.llm.faux = false
      srv.gateway.seen.length = 0
      // 假→真：旧页面带假模型 ID 应被 400，不发真实请求
      const staleFake = await srv.call('POST', '/v1/chat/stream', { body: { prompt: 'hi', model: 'ap-dev' } })
      assert.equal(staleFake.status, 400)
      assert.match(staleFake.text, /不在你可用的清单里/)
      assert.equal(srv.gateway.seen.length, 0)
      const staleFakeCompact = await srv.call('POST', '/v1/compact', { body: { sessionKey: 'main', model: 'ap-dev' } })
      assert.equal(staleFakeCompact.status, 400)
      assert.equal(srv.gateway.seen.length, 0)
      // 未指定模型压缩走真模型成功（独立会话）
      const realAuto = await srv.call('POST', '/v1/compact', { body: { sessionKey: 'real-main' } })
      assert.equal(realAuto.status, 200)
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })

  test('权限与未知模型拒绝：不在当前清单里的模型不能静默改投第一个', async () => {
    const srv = await startService((baseUrl) => [{ model: 'real-a', server: baseUrl, key: 'k' }])
    try {
      const unknown = await srv.call('POST', '/v1/chat/stream', { body: { prompt: 'hi', model: 'real-b' } })
      assert.equal(unknown.status, 400)
      assert.match(unknown.text, /不在你可用的清单里/)
      assert.equal(srv.gateway.seen.length, 0)

      const unknownCompact = await srv.call('POST', '/v1/compact', { body: { sessionKey: 'main', model: 'real-b' } })
      assert.equal(unknownCompact.status, 400)
      assert.match(unknownCompact.text, /不在你可用的清单里/)
      assert.equal(srv.gateway.seen.length, 0)

      const emptyCompact = await srv.call('POST', '/v1/compact', { body: { sessionKey: 'empty-main' } })
      assert.equal(emptyCompact.status, 200)
      assert.ok(srv.gateway.seen.length >= 1, '未指定模型的压缩确实调用了当前清单里的默认模型')
      srv.gateway.seen.length = 0
      const emptyChat = await fetch(`${srv.base}/v1/chat/stream`, {
        method: 'POST', headers: { 'X-Username': 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi', model: 'real-b' }),
      })
      assert.equal(emptyChat.status, 400)
      assert.match(await emptyChat.text(), /不在你可用的清单里/)
      assert.equal(srv.gateway.seen.length, 0)
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })
})

describe('生产环境拒绝假模型：持久化开关已开启时冷启动必须拒绝', () => {
  test('系统配置表里 llm.faux.enabled=true，生产环境冷启动校验失败', async () => {
    const { loadConfig, validate } = await import('../src/config.js')
    const { createRuntimeConfig } = await import('../src/settings/runtime-config.js')
    const prod = loadConfig({
      cwd: '/nonexistent',
      env: {
        NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@localhost/ap', LLM_MODE: 'db',
        SANDBOX_MODE: 'none', CONSOLE_USERS: 'admin:secret', AUTH_ALLOW_REGISTER: 'false',
      },
    })
    let version = 0n
    const rows = new Map([['llm.faux.enabled', { code: 'llm.faux.enabled', value: 'true', module: 'llm' }]])
    const client = {
      systemSettingRevision: { findUniqueOrThrow: async () => ({ version }) },
      $transaction: async (fn) => fn({
        $executeRaw: async () => {},
        systemSettingRevision: { findUniqueOrThrow: async () => ({ version }) },
        systemSetting: { findMany: async () => [...rows.values()], upsert: async ({ create }) => { rows.set(create.code, create); version++ } },
      }),
    }
    const settings = createRuntimeConfig({ client, defaults: prod, logger: { warn() {} } })
    await assert.rejects(settings.loadInitial(), /生产环境禁止开启假模型/)
    // 直接校验绑定后的快照也必须拒绝（冷启动顺序与 index.js 一致）
    await assert.rejects(async () => {
      const s2 = createRuntimeConfig({ client: { ...client, $transaction: async (fn) => fn({
        $executeRaw: async () => {},
        systemSettingRevision: { findUniqueOrThrow: async () => ({ version }) },
        systemSetting: { findMany: async () => [...rows.values()], upsert: async () => {} },
      }) }, defaults: prod, logger: { warn() {} } })
      await s2.loadInitial()
      validate(s2.bind())
    }, /生产环境禁止开启假模型/)
  })
})

describe('GET /v1/models：顶层 faux / fauxModelId 与清单来自同一路由快照', () => {
  const fakeModel = { model: 'ap-dev', server: 'http://localhost:0', key: '', contextWindow: 128000, maxTokens: 4096, input: ['text'], reasoning: false, api: 'ap-faux', provider: 'ap-faux' }
  const realModels = (baseUrl) => [
    { model: 'real-a', server: baseUrl, key: 'SECRET_REAL_KEY_A' },
    { model: 'real-b', server: baseUrl, key: 'SECRET_REAL_KEY_B' },
  ]

  function makeModelsServer({ realImpl, fauxImpl } = {}) {
    const config = buildHttpConfig()
    const real = {
      invalidated: [],
      getLlmAccess: realImpl || (async () => ({ models: realModels('http://127.0.0.1:1/v1'), apiKey: 'SECRET_REAL_KEY_A' })),
      invalidate(subject) { this.invalidated.push(subject) },
    }
    const faux = { getLlmAccess: fauxImpl || (async () => ({ models: [fakeModel], apiKey: '' })) }
    const broker = createSwitchableBroker({ config, real, faux })
    const store = createMemorySessionStore()
    const runService = createRunService({ config, logger: silent, store, sandbox: { mode: 'none' }, broker, metrics: { recordRun() {} } })
    const app = createServer({
      config, logger: silent,
      identity: { resolve: async (req) => ({ username: req.headers['x-username'] || 'u1', credential: 'cred-1', credentialSource: 'test' }) },
      broker, runService, store, metrics: { snapshot: () => ({}) },
    })
    return {
      config, broker, real, app,
      async listen() {
        await app.listen(0)
        const base = `http://127.0.0.1:${app.server.address().port}`
        return {
          base,
          call: async (path, username = 'u1') => {
            const res = await fetch(`${base}${path}`, { headers: { 'X-Username': username } })
            const text = await res.text()
            let body = null
            try { body = text ? JSON.parse(text) : null } catch { body = null }
            return { status: res.status, body, text }
          },
        }
      },
    }
  }

  test('真模式：faux=false、fauxModelId=null，只回真实清单且不含凭据', async () => {
    const srv = makeModelsServer()
    try {
      const { call } = await srv.listen()
      const res = await call('/v1/models')
      assert.equal(res.status, 200)
      assert.equal(res.body.faux, false)
      assert.equal(res.body.fauxModelId, null)
      assert.deepEqual(res.body.models.map((m) => m.id), ['real-a', 'real-b'])
      assert.ok(!res.text.includes('SECRET_REAL_KEY'), '真实 key 不能下发')
      assert.ok(!res.text.includes('cred-1'), 'credential 不能下发')
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })

  test('假模式：faux=true、fauxModelId=实际假模型 ID，清单只有假模型且不含凭据', async () => {
    const srv = makeModelsServer()
    srv.config.llm.faux = true
    try {
      const { call } = await srv.listen()
      const res = await call('/v1/models')
      assert.equal(res.status, 200)
      assert.equal(res.body.faux, true)
      assert.equal(res.body.fauxModelId, 'ap-dev')
      assert.deepEqual(res.body.models.map((m) => m.id), ['ap-dev'])
      assert.ok(!res.text.includes('SECRET_REAL_KEY'), '即使假模式也不能带出真实 key')
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })

  test('真→假交错切换：清单生成后到响应前开关变了，响应仍与这一次 access 快照一致', async () => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    let entered
    const enteredPromise = new Promise((resolve) => { entered = resolve })
    const srv = makeModelsServer({
      realImpl: async () => {
        entered()
        await gate
        return { models: realModels('http://127.0.0.1:1/v1'), apiKey: 'SECRET_REAL_KEY_A' }
      },
    })
    try {
      const { call } = await srv.listen()
      const pending = call('/v1/models')
      await enteredPromise
      // access 已经按真模型取到了，但响应还没写出；此时开关切到假模型
      srv.config.llm.faux = true
      release()
      const res = await pending
      assert.equal(res.body.faux, false, '响应必须报这次清单实际来源（真），不能另读当前开关报 faux')
      assert.equal(res.body.fauxModelId, null)
      assert.deepEqual(res.body.models.map((m) => m.id), ['real-a', 'real-b'])
      assert.ok(!res.text.includes('SECRET_REAL_KEY'))
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })

  test('假→真交错切换：假 access 延迟期间切回真，响应仍报 faux=true 且 fauxModelId 为假模型', async () => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    let entered
    const enteredPromise = new Promise((resolve) => { entered = resolve })
    const srv = makeModelsServer({
      fauxImpl: async () => {
        entered()
        await gate
        return { models: [fakeModel], apiKey: '' }
      },
    })
    srv.config.llm.faux = true
    try {
      const { call } = await srv.listen()
      const pending = call('/v1/models')
      await enteredPromise
      srv.config.llm.faux = false
      release()
      const res = await pending
      assert.equal(res.body.faux, true)
      assert.equal(res.body.fauxModelId, 'ap-dev')
      assert.deepEqual(res.body.models.map((m) => m.id), ['ap-dev'])
      assert.ok(!res.text.includes('SECRET_REAL_KEY'))
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })

  test('refresh=1 失效真缓存并透传 stale 与权限结果；缓存响应不串用户', async () => {
    const srv = makeModelsServer({
      realImpl: async (subject) => ({
        models: subject.username === 'vip'
          ? realModels('http://127.0.0.1:1/v1')
          : [{ model: 'shared', server: 'http://127.0.0.1:1/v1', key: 'SECRET_SHARED_KEY' }],
        apiKey: 'SECRET_REAL_KEY_A',
        stale: true,
      }),
    })
    try {
      const { call } = await srv.listen()
      const normal = await call('/v1/models?refresh=1', 'normal')
      assert.equal(normal.body.faux, false)
      assert.equal(normal.body.fauxModelId, null)
      assert.deepEqual(normal.body.models.map((m) => m.id), ['shared'])
      assert.equal(normal.body.stale, true)
      assert.equal(srv.real.invalidated.length, 1)
      assert.equal(srv.real.invalidated[0].username, 'normal')
      assert.ok(!normal.text.includes('SECRET_SHARED_KEY'))

      const vip = await call('/v1/models', 'vip')
      assert.deepEqual(vip.body.models.map((m) => m.id), ['real-a', 'real-b'])
      assert.equal(vip.body.faux, false)
      assert.equal(vip.body.fauxModelId, null)
      assert.ok(!vip.text.includes('SECRET_REAL_KEY'))
    } finally { await srv.app.close({ timeoutMs: 500 }) }
  })
})
