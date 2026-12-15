import test from 'node:test'
import assert from 'node:assert/strict'
import { TextEncoder } from 'node:util'

/**
 * 旧页面在运行期真假模型切换后的模型选择回归。
 *
 * 页面不重启（state 还是旧的）时，聊天与压缩在发请求前必须先刷新 /healthz 与
 * /v1/models?refresh=1，再按刷新结果决定实际传出的 model：
 *   - 真 → 假：用假模型，但保留用户原先明确选过的真实模型
 *   - 假 → 真：只恢复明确选过且仍有权的真实模型，否则阻止并要求重选
 *   - 没明确选过模型：默认值不算明确选择；未指定模型的压缩不传 model
 *   - 刷新失败（接口失败或 stale 缓存）：不发对话/压缩请求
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
const { loadModels, setModel, send, compactCurrentSession } = await import('../src/stores/app.js')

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

/** 可切换模式/清单的假后端；记录每个请求的方法、URL、解析后的 body，保持调用顺序 */
function backend(initial = {}) {
  const server = {
    mode: initial.mode || 'db',
    models: initial.models || [{ id: 'real-a', name: 'Real A' }, { id: 'real-b', name: 'Real B' }],
    stale: false,
    failModels: false,
    failHealth: false,
    calls: [],
  }
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    server.calls.push({ url, method, body })
    if (url === '/healthz') {
      if (server.failHealth) return json(502, { message: 'health down' })
      return json(200, { ok: true, llmMode: server.mode, authMode: 'dev', features: { memory: false, runResume: false, artifacts: false } })
    }
    if (url.startsWith('/v1/models')) {
      if (server.failModels) return json(502, { message: '目录刷新失败' })
      const models = server.mode === 'faux'
        ? [{ id: 'ap-dev', name: '本地开发假模型' }]
        : server.models
      return json(200, { models, user: { username: 'dev' }, stale: server.stale })
    }
    if (url === '/v1/chat/stream' && method === 'POST') {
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

async function freshPage(server, { saved = '', modelMode } = {}) {
  cells.clear()
  if (saved) cells.set('ap.model', saved)
  Object.assign(state, {
    health: { llmMode: server.mode, authMode: 'dev', features: { memory: false, runResume: false, artifacts: false } },
    features: { memory: false, runResume: false, artifacts: false },
    models: [],
    modelId: '',
    modelMode: '',
    modelNeedsReselect: false,
    user: null,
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
  if (modelMode) state.modelMode = modelMode
  await loadModels()
}

const posts = (server, path) => server.calls.filter((call) => call.method === 'POST' && call.url === path)
const refreshCalls = (server) => server.calls.filter((call) => call.url === '/healthz' || call.url.startsWith('/v1/models'))
const resetCalls = (server) => { server.calls.length = 0 }

test('旧页面真→假→真：聊天转假用假模型，保留明确选择并在切回后恢复', async () => {
  const server = backend({ mode: 'db' })
  await freshPage(server, { saved: 'real-b' })
  assert.equal(state.modelId, 'real-b')
  assert.equal(state.modelMode, 'db')

  server.mode = 'faux'
  resetCalls(server)
  state.draft = '你好'
  await send()
  assert.deepEqual(refreshCalls(server).map((call) => call.url), ['/healthz', '/v1/models?refresh=1'])
  assert.equal(posts(server, '/v1/chat/stream').length, 1)
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'ap-dev')
  assert.equal(state.modelId, 'ap-dev')
  assert.equal(cells.get('ap.model'), 'real-b', '假模型期间不覆盖用户明确选过的真实模型')

  server.mode = 'db'
  server.models = [{ id: 'real-a', name: 'Real A' }, { id: 'real-b', name: 'Real B' }]
  resetCalls(server)
  state.draft = '再来'
  await send()
  assert.equal(refreshCalls(server).length, 2)
  assert.equal(posts(server, '/v1/chat/stream').length, 1)
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'real-b')
  assert.equal(state.modelId, 'real-b')
})

test('假转真：明确选过的模型失权时阻止聊天并要求重选，之后重选可继续', async () => {
  const server = backend({ mode: 'db' })
  await freshPage(server, { saved: 'real-b' })

  server.mode = 'faux'
  state.draft = '第一次'
  await send()
  assert.equal(state.modelId, 'ap-dev')

  server.mode = 'db'
  server.models = [{ id: 'real-a', name: 'Real A' }]
  resetCalls(server)
  state.draft = '不应该发出去'
  await send()
  assert.equal(refreshCalls(server).length, 2)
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

test('假转真：从未明确选过模型时默认值不算选择，聊天阻止且不静默投默认', async () => {
  const server = backend({ mode: 'db' })
  await freshPage(server)
  assert.equal(state.modelId, 'real-a', '首次加载默认显示第一个模型')
  assert.equal(cells.has('ap.model'), false, '默认值不写入 localStorage')

  server.mode = 'faux'
  state.draft = '假模型下聊一轮'
  await send()
  assert.equal(posts(server, '/v1/chat/stream')[0].body.model, 'ap-dev')

  server.mode = 'db'
  resetCalls(server)
  state.draft = '不能自动投默认'
  await send()
  assert.equal(posts(server, '/v1/chat/stream').length, 0)
  assert.equal(state.modelId, '')
  assert.equal(state.modelNeedsReselect, true)
  assert.match(state.banner, /没有明确选择|重新选择/)
  assert.equal(cells.has('ap.model'), false)
})

test('刷新失败（接口报错或 stale 缓存）：聊天与显式指定模型压缩都不盲发', async () => {
  for (const failure of ['error', 'stale', 'health']) {
    const server = backend({ mode: 'db' })
    await freshPage(server, { saved: 'real-b' })
    resetCalls(server)
    if (failure === 'error') server.failModels = true
    if (failure === 'stale') server.stale = true
    if (failure === 'health') server.failHealth = true

    state.draft = '不能发'
    await send()
    assert.equal(posts(server, '/v1/chat/stream').length, 0, `${failure}: 聊天不发请求`)
    assert.equal(refreshCalls(server).length, 2, `${failure}: 先尝试刷新健康与模型`)
    assert.match(state.banner, /刷新失败|未发送/)

    resetCalls(server)
    await compactCurrentSession()
    assert.equal(posts(server, '/v1/compact').length, 0, `${failure}: 压缩不发请求`)
    assert.equal(refreshCalls(server).length, 2, `${failure}: 压缩前同样刷新`)
    assert.equal(state.compacting, false)
    assert.match(state.banner, /刷新失败|未发送/)
  }
})

test('显式指定模型压缩：真→假传假模型，切回真只在明确选择仍有权时恢复', async () => {
  const server = backend({ mode: 'db' })
  await freshPage(server, { saved: 'real-b' })

  server.mode = 'faux'
  resetCalls(server)
  await compactCurrentSession()
  assert.deepEqual(refreshCalls(server).map((call) => call.url), ['/healthz', '/v1/models?refresh=1'])
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1', model: 'ap-dev' })
  assert.equal(cells.get('ap.model'), 'real-b')

  server.mode = 'db'
  resetCalls(server)
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1', model: 'real-b' })
  assert.equal(state.modelId, 'real-b')
})

test('显式指定模型压缩失权：假转真后阻止并要求重选，不发请求', async () => {
  const server = backend({ mode: 'db' })
  await freshPage(server, { saved: 'real-b' })

  server.mode = 'faux'
  await compactCurrentSession()
  assert.equal(posts(server, '/v1/compact').length, 1)

  server.mode = 'db'
  server.models = [{ id: 'real-a', name: 'Real A' }]
  resetCalls(server)
  await compactCurrentSession()
  assert.equal(refreshCalls(server).length, 2)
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
  const server = backend({ mode: 'db' })
  await freshPage(server)
  assert.equal(cells.has('ap.model'), false)

  resetCalls(server)
  await compactCurrentSession()
  assert.deepEqual(refreshCalls(server).map((call) => call.url), ['/healthz', '/v1/models?refresh=1'])
  assert.equal(posts(server, '/v1/compact').length, 1)
  assert.deepEqual(posts(server, '/v1/compact')[0].body, { sessionKey: 's1' })
  assert.equal('model' in posts(server, '/v1/compact')[0].body, false)
})

test('真模式显式选择失权：不退回默认模型，阻止聊天与压缩', async () => {
  const server = backend({ mode: 'db' })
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
