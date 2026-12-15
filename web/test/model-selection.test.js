import test from 'node:test'
import assert from 'node:assert/strict'
import { TextEncoder } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * 旧页面在运行期真假模型切换后的模型选择回归。
 *
 * 启动加载、聊天和压缩都以 GET /v1/models（含 refresh=1）的同一次响应为准：
 * 顶层 faux:boolean + fauxModelId:string|null，不拼接 /healthz。
 * 覆盖启动、聊天、压缩、错配和双向切换，以及等待刷新时切会话/账号/项目/智能体、
 * 继续编辑、增删附件、切走再返回、重复发送和迟到响应的归属保护。
 */

function installBrowser() {
  const cells = new Map()
  globalThis.localStorage = {
    getItem: (key) => (cells.has(key) ? cells.get(key) : null),
    setItem: (key, value) => cells.set(key, String(value)),
    removeItem: (key) => cells.delete(key),
  }
  globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({ content: {}, setAttribute() {}, innerHTML: '' }) }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.location = { pathname: '/', search: '', hash: '', origin: 'http://127.0.0.1:8787' }
  globalThis.history = { pushState() {}, replaceState() {} }
  return cells
}

const cells = installBrowser()
const { state } = await import('../src/stores/app.js')
const { submitGenuiAnswer, cancelGenuiInteraction } = await import('../src/stores/chat.js')
const { loadModels, setModel, send, compactCurrentSession, explicitModelId } = await import('../src/stores/app.js')

function json(status, payload) {
  const text = JSON.stringify(payload)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => '' },
    text: async () => text,
  }
}

function sse(frames) {
  const text = frames.map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  const bytes = new TextEncoder().encode(text)
  return {
    ok: true,
    status: 200,
    headers: { get: () => '' },
    body: {
      getReader() {
        let sent = false
        return { async read() { if (sent) return { done: true, value: undefined }; sent = true; return { done: false, value: bytes } } }
      },
    },
    text: async () => text,
  }
}

/** 可切换模式/清单/延迟的假后端；记录每个请求的方法、URL、解析后的 body，保持调用顺序 */
function backend(initial = {}) {
  const server = {
    faux: Boolean(initial.faux),
    models: initial.models || [{ id: 'real-a', name: 'Real A' }, { id: 'real-b', name: 'Real B' }],
    fauxModelId: initial.fauxModelId ?? 'ap-dev',
    overrideResponse: null,
    stale: false,
    failModels: false,
    calls: [],
    gates: [],
    autoGate: null,
  }
  server.modelsPayload = () => {
    if (server.overrideResponse) return server.overrideResponse
    if (server.faux) return { models: [{ id: server.fauxModelId, name: '本地开发假模型' }], faux: true, fauxModelId: server.fauxModelId }
    return { models: server.models, faux: false, fauxModelId: null }
  }
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    const call = { url, method, body, username: init.headers['X-Username'] }
    server.calls.push(call)
    if (url === '/healthz') {
      return json(200, { ok: true, llmMode: server.faux ? 'faux' : 'db', authMode: 'dev', features: { memory: false, runResume: false, artifacts: false } })
    }
    if (url.startsWith('/v1/models')) {
      // 可控延迟：每个排队 gate 在响应前等待，便于在等待期间真实操作用户动作
      if (server.autoGate) await server.autoGate(call, url)
      else if (server.gates.length) await server.gates.shift()()
      if (server.failModels) return json(502, { message: '目录刷新失败' })
      const payload = server.modelsPayload()
      return json(200, { ...payload, user: { username: call.username }, stale: server.stale || payload.stale === true })
    }
    if (url === '/v1/chat/stream' && method === 'POST') {
      if (server.rejectModel) return json(400, { code: 'BAD_REQUEST', message: '模型不在可用清单', details: { available: ['real-b'] } })
      return sse([
        { event: 'run_start', data: { runId: 'r1' } },
        { event: 'text', data: { text: 'ok' } },
        { event: 'final', data: { text: 'ok' } },
      ])
    }
    if (url === '/v1/compact' && method === 'POST') return json(200, { ok: true, tokensBefore: 1200 })
    if (url.startsWith('/v1/sessions') && method === 'GET') {
      if (url === '/v1/sessions') return json(200, { sessions: [], nextCursor: '', hasMore: false })
      return json(200, { sessionKey: 's1', title: '会话', messages: [], agentId: '' })
    }
    return json(200, { ok: true })
  }
  return server
}

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

async function freshPage(server, { saved = '', mode = 'real', healthMode } = {}) {
  cells.clear()
  cells.set('ap.devUsername', 'dev')
  state.health = { llmMode: healthMode || (server.faux ? 'faux' : 'db'), authMode: 'dev', features: { memory: false, runResume: false, artifacts: false } }
  Object.assign(state, {
    features: { memory: false, runResume: false, artifacts: false },
    models: [],
    modelId: '',
    modelMode: mode === 'empty' ? '' : '',
    modelNeedsReselect: false,
    user: { username: 'dev' },
    account: { username: 'dev' },
    needLogin: false,
    projectId: 'p1',
    agentId: 'a1',
    banner: '',
    live: null,
    compacting: false,
    pendingNew: false,
    loadingSession: false,
    activeKey: 's1',
    sessions: [],
    turns: [],
    draft: '',
    attachments: [],
    composerContext: null,
    composerError: '',
    view: 'chat',
  })
  await loadModels()
  if (saved) setModel(saved)
}

const posts = (server, path) => server.calls.filter((call) => call.method === 'POST' && call.url === path)
const modelCalls = (server) => server.calls.filter((call) => call.url.startsWith('/v1/models'))
const resetCalls = (server) => { server.calls.length = 0 }

test('启动加载只认 /v1/models 顶层 faux/fauxModelId，不拼接 /healthz；真模式默认第一个，假模式默认实际假模型', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { healthMode: 'faux' })
  assert.equal(state.modelMode, 'real', 'healthz 的旧 llmMode 不能覆盖响应里的 faux')
  assert.equal(state.modelId, 'real-a')
  assert.equal(modelCalls(server).length, 1)
  assert.equal(server.calls.some((call) => call.url === '/healthz'), false, '启动加载不请求 /healthz')

  server.faux = true
  server.fauxModelId = 'fake-x'
  await loadModels()
  assert.equal(state.modelMode, 'faux')
  assert.equal(state.modelId, 'fake-x')
  assert.deepEqual(state.models.map((m) => m.id), ['fake-x'])
  assert.equal(cells.has('ap.model'), false, '假模式默认不算明确选择')
})

test('启动错配/缺失响应拒绝：不发请求、显示提示', async () => {
  const cases = [
    ['缺 faux', { models: [{ id: 'real-a' }], fauxModelId: null }],
    ['缺 fauxModelId', { models: [{ id: 'real-a' }], faux: false }],
    ['假模式 fauxModelId 为 null', { models: [{ id: 'ap-dev' }], faux: true, fauxModelId: null }],
    ['假模式清单与 fauxModelId 不一致', { models: [{ id: 'ap-dev' }], faux: true, fauxModelId: 'other' }],
    ['假模式混入真模型', { models: [{ id: 'ap-dev' }, { id: 'real-a' }], faux: true, fauxModelId: 'ap-dev' }],
    ['真模式 fauxModelId 非 null', { models: [{ id: 'real-a' }], faux: false, fauxModelId: 'ap-dev' }],
    ['faux 非布尔', { models: [{ id: 'real-a' }], faux: 'yes', fauxModelId: null }],
    ['stale 缓存', { models: [{ id: 'real-a' }], faux: false, fauxModelId: null, stale: true }],
  ]
  for (const [label, payload] of cases) {
    const server = backend()
    server.overrideResponse = payload
    await freshPage(server)
    assert.equal(state.models.length, 0, `${label}: 拒绝启动清单`)
    assert.equal(state.modelMode, '', `${label}: 不记录推断模式`)
    assert.notEqual(state.modelNeedsReselect, false, `${label}: 需要重新确认`)
    assert.match(state.banner, /模型清单|刷新失败/, label)
    resetCalls(server)
    state.draft = '不能发'
    await send()
    assert.equal(posts(server, '/v1/chat/stream').length, 0, `${label}: 启动无效时不盲发聊天`)
  }
})

test('旧页面真→假→真：聊天转假用 fauxModelId，保留明确选择并在切回后恢复', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })
  assert.equal(state.modelId, 'real-b')
  assert.equal(state.modelMode, 'real')

  server.faux = true
  server.fauxModelId = 'fake-real-id'
  resetCalls(server)
  state.draft = '你好'
  await send()
  assert.deepEqual(modelCalls(server).map((call) => call.url), ['/v1/models?refresh=1'])
  assert.equal(server.calls.some((call) => call.url === '/healthz'), false)
  assert.equal(posts(server, '/v1/chat/stream').length, 1)
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'fake-real-id')
  assert.equal(state.modelId, 'fake-real-id')
  assert.equal(explicitModelId(), 'real-b', '假模型期间不覆盖用户明确选过的真实模型')

  server.faux = false
  server.models = [{ id: 'real-a', name: 'Real A' }, { id: 'real-b', name: 'Real B' }]
  resetCalls(server)
  state.draft = '再来'
  await send()
  assert.equal(modelCalls(server).length, 1)
  assert.equal(posts(server, '/v1/chat/stream').length, 1)
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'real-b')
  assert.equal(state.modelId, 'real-b')
})

test('假转真：明确选过的模型失权时阻止聊天并要求重选，之后重选可继续', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })

  server.faux = true
  state.draft = '第一次'
  await send()
  assert.equal(state.modelId, 'ap-dev')

  server.faux = false
  server.models = [{ id: 'real-a', name: 'Real A' }]
  resetCalls(server)
  state.draft = '不应该发出去'
  await send()
  assert.equal(modelCalls(server).length, 1)
  assert.equal(posts(server, '/v1/chat/stream').length, 0, '失权后不发请求')
  assert.equal(state.modelId, '')
  assert.equal(state.modelNeedsReselect, true)
  assert.equal(state.draft, '不应该发出去', '阻止时不丢草稿')
  assert.match(state.banner, /重新选择/)
  assert.deepEqual(state.models.map((model) => model.id), ['real-a'])

  setModel('real-a')
  resetCalls(server)
  state.draft = '现在可以了'
  await send()
  assert.equal(posts(server, '/v1/chat/stream').length, 1)
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'real-a')
  assert.equal(state.modelNeedsReselect, false)
})

for (const cancel of [false, true]) test(`表单 cancel=${cancel}：重选前不发，旧模型 400 保留输入，归属变化取消`, async () => {
  const server = backend({ faux: true })
  await freshPage(server)
  const block = { interactionId: 'card', status: 'pending', fields: [{ name: 'topic', type: 'string' }] }
  const values = { topic: '保留的输入' }
  const answer = () => cancel ? cancelGenuiInteraction(block) : submitGenuiAnswer(block, values)
  server.faux = false
  resetCalls(server)
  const realModels = server.models
  server.models = []
  assert.equal((await answer()).ok, false)
  assert.equal(state.modelNeedsReselect, true)
  server.models = realModels
  assert.equal((await answer()).ok, false)
  assert.equal(state.modelNeedsReselect, true)
  assert.equal(block.status, 'pending')
  assert.equal(posts(server, '/v1/chat/stream').length, 0)
  setModel('real-a')
  const gate = deferred()
  server.gates.push(() => gate.promise)
  const pending = answer()
  state.activeKey = 's2'
  gate.resolve()
  assert.equal((await pending).ok, false)
  assert.equal(posts(server, '/v1/chat/stream').length, 0)
  state.activeKey = 's1'
  server.rejectModel = true
  assert.equal((await answer()).code, 'busy')
  assert.equal(block.status, 'pending')
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'real-a')
  server.rejectModel = false
  setModel('real-b')
  assert.equal((await answer()).ok, true)
  const { body } = posts(server, '/v1/chat/stream')[1]
  assert.equal(body.model, 'real-b')
  assert.deepEqual(body.genuiAnswer, { interactionId: 'card', ...(cancel ? { cancelled: true } : { values: { topic: '保留的输入' } }) })
  assert.equal(block.status, cancel ? 'cancelled' : 'submitted')
})

test('假转真：从未明确选过模型时绝不回落清单首个真实模型，聊天阻止且不静默投默认', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  assert.equal(state.modelId, 'real-a', '首次加载默认显示第一个模型')
  assert.equal(cells.has('ap.model'), false, '默认值不写入 localStorage')

  server.faux = true
  state.draft = '假模型下聊一轮'
  await send()
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'ap-dev')

  server.faux = false
  resetCalls(server)
  state.draft = '不能自动投默认'
  await send()
  assert.equal(posts(server, '/v1/chat/stream').length, 0)
  assert.equal(state.modelId, '')
  assert.equal(state.modelNeedsReselect, true)
  assert.match(state.banner, /没有明确选择|重新选择/)
  assert.equal(cells.has('ap.model'), false)

  resetCalls(server)
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 0, '要求重选时未指定模型压缩也不能绕过')
})

test('刷新失败（接口报错或 stale 缓存）：聊天与显式指定模型压缩都不盲发', async () => {
  for (const failure of ['error', 'stale', 'mismatch']) {
    const server = backend({ faux: false })
    await freshPage(server, { saved: 'real-b' })
    resetCalls(server)
    if (failure === 'error') server.failModels = true
    if (failure === 'stale') server.stale = true
    if (failure === 'mismatch') server.overrideResponse = { models: [{ id: 'real-b' }], faux: false, fauxModelId: 'ap-dev' }

    state.draft = '不能发'
    await send()
    assert.equal(posts(server, '/v1/chat/stream').length, 0, `${failure}: 聊天不发请求`)
    assert.equal(modelCalls(server).length, 1, `${failure}: 只刷新 /v1/models`)
    assert.match(state.banner, /刷新失败|响应无效|未发送/)

    resetCalls(server)
    await compactCurrentSession()
    assert.equal(posts(server, '/v1/compact').length, 0, `${failure}: 压缩不发请求`)
    assert.equal(modelCalls(server).length, 1, `${failure}: 压缩前同样刷新`)
    assert.equal(state.compacting, false)
    assert.match(state.banner, /刷新失败|响应无效|未发送/)
  }
})

test('显式指定模型压缩：真→假传 fauxModelId，切回真只在明确选择仍有权时恢复', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })

  server.faux = true
  resetCalls(server)
  await compactCurrentSession()
  assert.deepEqual(modelCalls(server).map((call) => call.url), ['/v1/models?refresh=1'])
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1', model: 'ap-dev' })
  assert.equal(explicitModelId(), 'real-b')

  server.faux = false
  resetCalls(server)
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1', model: 'real-b' })
  assert.equal(state.modelId, 'real-b')
})

test('显式指定模型压缩失权：假转真后阻止并要求重选，不发请求', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })

  server.faux = true
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 1)

  server.faux = false
  server.models = [{ id: 'real-a', name: 'Real A' }]
  resetCalls(server)
  await compactCurrentSession()
  assert.equal(modelCalls(server).length, 1)
  assert.equal(posts(server, '/v1/compact').length, 0)
  assert.equal(state.modelId, '')
  assert.equal(state.modelNeedsReselect, true)
  assert.match(state.banner, /重新选择/)
  assert.equal(state.compacting, false)

  setModel('real-a')
  resetCalls(server)
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1', model: 'real-a' })
})

test('未指定模型的压缩保留原语义：不传 model，仍先刷新，失败不盲发', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  assert.equal(cells.has('ap.model'), false)

  resetCalls(server)
  await compactCurrentSession()
  assert.deepEqual(modelCalls(server).map((call) => call.url), ['/v1/models?refresh=1'])
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1' })
  assert.equal('model' in posts(server, '/v1/compact')[0].body, false)
})

test('真模式显式选择失权：不退回默认模型，阻止聊天与压缩', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })

  server.models = [{ id: 'real-a', name: 'Real A' }]
  resetCalls(server)
  state.draft = '失权了'
  await send()
  assert.equal(posts(server, '/v1/chat/stream').length, 0)
  assert.equal(state.modelId, '')
  assert.equal(state.modelNeedsReselect, true)
  assert.match(state.banner, /重新选择/)

  resetCalls(server)
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 0)
  assert.equal(state.compacting, false)
  assert.match(state.banner, /重新选择/)
})

/* ─────────── 归属保护：刷新等待期间的会话/账号/项目/智能体/草稿/附件 ─────────── */

async function delayedSend(server, setup, mutate) {
  const gate = deferred()
  server.autoGate = async (_call, url) => {
    if (url.includes('refresh=1')) await gate.promise
  }
  state.draft = setup.draft || ''
  state.attachments = setup.attachments || []
  state.activeKey = setup.activeKey || 's1'
  const pending = send()
  await sleep(0)
  mutate()
  gate.resolve()
  await pending
  server.autoGate = null
}

test('等待刷新时切会话再新输入：不把 A 的文本/附件交给 B，不清 B 草稿，不发 A 请求', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  const attachment = { id: 'att-a', name: 'a.txt', kind: 'document', size: 3, text: 'aaa' }
  resetCalls(server)
  await delayedSend(server, { draft: 'A 的问题', attachments: [attachment], activeKey: 's1' }, () => {
    state.activeKey = 's2'
    state.turns = []
    state.draft = 'B 新输入'
    state.attachments = []
  })
  assert.equal(posts(server, '/v1/chat/stream').length, 0, 'A 的请求被取消')
  assert.equal(state.draft, 'B 新输入', 'B 的草稿完整')
  assert.deepEqual(state.attachments, [])
  assert.equal(state.turns.length, 0, 'A 的气泡没有写进 B')
  assert.equal(globalThis.localStorage.getItem('ap.draft.s2'), null)
  assert.equal(globalThis.localStorage.getItem('ap.draft.s1'), null, 'A 的草稿仍在原处，未被清')
})

test('等待刷新时切走再返回同一会话：旧动作取消且不发出，保留草稿', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  const attachment = { id: 'att-a', name: 'a.txt', kind: 'document', size: 3, text: 'aaa' }
  resetCalls(server)
  await delayedSend(server, { draft: 'A 的问题', attachments: [attachment], activeKey: 's1' }, () => {
    state.activeKey = 's2'
    state.activeKey = 's1'
    state.draft = '新输入'
  })
  assert.equal(posts(server, '/v1/chat/stream').length, 0, '切走再返回也取消')
  assert.equal(state.draft, '新输入')
})

test('等待刷新时同会话继续编辑或改附件：取消旧发送，不清新输入', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  const attachment = { id: 'att-a', name: 'a.txt', kind: 'document', size: 3, text: 'aaa' }
  for (const mutate of [
    () => { state.draft = 'A 的问题，继续写' },
    () => { state.attachments = [...state.attachments, { id: 'att-b', name: 'b.txt', kind: 'document', size: 3, text: 'bbb' }] },
    () => { state.attachments = state.attachments.filter((a) => a.id !== 'att-a') },
  ]) {
    await freshPage(server)
    resetCalls(server)
    const before = { id: attachment.id, name: attachment.name, kind: attachment.kind, size: attachment.size, text: attachment.text }
    state.attachments = [before]
    state.draft = ''
    const gate = deferred()
    server.autoGate = async (_call, url) => { if (url.includes('refresh=1')) await gate.promise }
    state.draft = 'A 的问题'
    const pending = send()
    await sleep(0)
    mutate()
    const draftAfter = state.draft
    const attachmentsAfter = state.attachments.slice()
    gate.resolve()
    await pending
    server.autoGate = null
    assert.equal(posts(server, '/v1/chat/stream').length, 0, '编辑/改附件后旧动作取消')
    assert.equal(state.draft, draftAfter)
    assert.deepEqual(state.attachments, attachmentsAfter)
  }
})

test('等待刷新时切账号、切项目、切智能体：均取消且不改当前草稿', async () => {
  for (const [label, mutate] of [
    ['用户', () => { state.user = { username: 'other' } }],
    ['账号', () => { state.account = { username: 'other' } }],
    ['需登录', () => { state.needLogin = true }],
    ['项目', () => { state.projectId = 'p2' }],
    ['智能体', () => { state.agentId = 'a2' }],
  ]) {
    const server = backend({ faux: false })
    await freshPage(server)
    resetCalls(server)
    await delayedSend(server, { draft: 'A 的问题', activeKey: 's1' }, () => {
      mutate()
      state.draft = '当前输入'
    })
    assert.equal(posts(server, '/v1/chat/stream').length, 0, `${label}: 不发送`)
    assert.equal(state.draft, '当前输入', `${label}: 草稿完整`)
  }
})

test('重复发送与迟到响应：同一输入只发一次；取消后的迟到响应不再触发发送或覆盖状态', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  resetCalls(server)
  const gate = deferred()
  server.autoGate = async (_call, url) => { if (url.includes('refresh=1')) await gate.promise }
  state.draft = '只发一次'
  const first = send()
  const second = send()
  await sleep(0)
  gate.resolve()
  await Promise.all([first, second])
  server.autoGate = null
  assert.equal(posts(server, '/v1/chat/stream').length, 1, '同输入重复点击只发一次')
  assert.equal(state.draft, '')

  // 迟到响应：切换会话后的响应即使回来也不能发消息或改 B 草稿
  await freshPage(server)
  resetCalls(server)
  const late = deferred()
  server.autoGate = async (_call, url) => { if (url.includes('refresh=1')) await late.promise }
  state.draft = 'A 迟到'
  const pending = send()
  await sleep(0)
  state.activeKey = 's2'
  state.turns = []
  state.draft = 'B 草稿'
  late.resolve()
  await pending
  server.autoGate = null
  assert.equal(posts(server, '/v1/chat/stream').length, 0)
  assert.equal(state.draft, 'B 草稿')
  assert.equal(state.turns.length, 0)
})

test('附件随请求目的：未被打断时只发送发起时捕获的文本与附件', async () => {
  const server = backend({ faux: false })
  await freshPage(server)
  const attachment = { id: 'att-a', name: 'a.txt', kind: 'document', size: 3, text: 'aaa' }
  resetCalls(server)
  state.draft = '带附件'
  state.attachments = [attachment]
  await send()
  assert.equal(posts(server, '/v1/chat/stream').length, 1)
  const body = posts(server, '/v1/chat/stream')[0].body
  assert.equal(body.prompt, '带附件')
  assert.deepEqual(body.attachments.map((a) => ({ name: a.name, text: a.text, kind: a.kind })), [{ name: 'a.txt', text: 'aaa', kind: 'document' }])
})

test('压缩等待期间切会话/账号：立即取消压缩请求且不污染目标状态', async () => {
  for (const [label, mutate] of [
    ['切会话', () => { state.activeKey = 's2' }],
    ['切账号', () => { state.account = { username: 'other' } }],
    ['切项目', () => { state.projectId = 'p2' }],
  ]) {
    const server = backend({ faux: false })
    await freshPage(server, { saved: 'real-b' })
    resetCalls(server)
    const gate = deferred()
    server.autoGate = async (_call, url) => { if (url.includes('refresh=1')) await gate.promise }
    const pending = compactCurrentSession()
    await sleep(0)
    mutate()
    assert.equal(state.compacting, false, `${label}: 归属变更立刻放开压缩状态`)
    gate.resolve()
    await pending
    server.autoGate = null
    assert.equal(posts(server, '/v1/compact').length, 0, `${label}: 取消压缩`)
    assert.equal(state.compacting, false, `${label}: 不残留压缩中`)
  }
})

test('同源另一页换号或退出：刷新前和延迟期间均取消聊天、默认和显式压缩', async () => {
  for (const [action, selected] of [[send, true], [compactCurrentSession, true], [compactCurrentSession, false]]) {
    for (const delayed of [false, true]) {
      for (const change of [
        () => cells.set('ap.devUsername', 'other'),
        () => cells.delete('ap.authToken'),
        () => cells.set('ap.authToken', 'replacement'),
      ]) {
        const server = backend({ faux: false })
        await freshPage(server)
        cells.set('ap.authToken', 'initial')
        await loadModels()
        if (selected) setModel('real-b')
        resetCalls(server)
        state.draft = '仅 A'
        const file = { id: 'a', name: 'a.txt', kind: 'document', size: 1, text: 'A' }
        state.attachments = [file]
        const gate = deferred()
        server.autoGate = () => gate.promise
        if (!delayed) change()
        const pending = action()
        if (delayed) change()
        gate.resolve()
        await pending
        assert.deepEqual(server.calls.map(c => [c.url, c.username]), delayed ? [['/v1/models?refresh=1', 'dev']] : [])
        assert.equal(state.draft, '仅 A')
        assert.deepEqual(state.attachments, [file])
        assert.equal(state.compacting, false)
      }
    }
  }
})

test('其他页的旧全局值不能覆盖本页选择；新账号从假切真也不能继承', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })
  cells.set('ap.model', 'real-a')
  state.draft = 'A'
  await send()
  assert.deepEqual(posts(server, '/v1/chat/stream').map(c => [c.username, c.body.model]), [['dev', 'real-b']])
  cells.set('ap.devUsername', 'other')
  state.account = { username: 'other' }
  server.faux = true
  await loadModels()
  server.faux = false
  resetCalls(server)
  state.draft = 'B'
  await send()
  await compactCurrentSession()
  assert.deepEqual(server.calls.map(c => [c.url, c.username]), Array(2).fill(['/v1/models?refresh=1', 'other']))
  assert.equal(state.draft, 'B')
  assert.match(state.banner, /重新选择/)
})

test('压缩重复点击只发一次；切走期间旧压缩结果不写回新会话', async () => {
  const server = backend({ faux: false })
  await freshPage(server, { saved: 'real-b' })
  resetCalls(server)
  const gate = deferred()
  server.autoGate = async (_call, url) => { if (url.includes('refresh=1')) await gate.promise }
  state.activeKey = 's1'
  const first = compactCurrentSession()
  const second = compactCurrentSession()
  await sleep(0)
  gate.resolve()
  await Promise.all([first, second])
  server.autoGate = null
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.equal(state.compacting, false)
})
