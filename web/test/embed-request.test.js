import test from 'node:test'
import assert from 'node:assert/strict'
import { TextEncoder } from 'node:util'

/**
 * 内嵌页的每一轮都必须带 embed=1。
 *
 * 服务端只在 body.embed===1 时才做内嵌的权限与快照校验；少了这个标记，
 * 请求就落回普通对话那条路 —— 私有智能体读不到就悄悄按通用智能体跑，
 * 角色就错了，而且没人报错。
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
  globalThis.location = { pathname: '/', search: '?embed=1', hash: '', origin: 'http://127.0.0.1:8787' }
  globalThis.history = { pushState() {}, replaceState() {} }
  return cells
}

const cells = installBrowser()
const { state } = await import('../src/stores/app.js')
const { send, submitGenuiAnswer } = await import('../src/stores/chat.js')
const { loadModels } = await import('../src/stores/models.js')

function json(status, payload) {
  const text = JSON.stringify(payload)
  return { ok: status >= 200 && status < 300, status, headers: { get: () => '' }, text: async () => text }
}

function sse(frames) {
  const text = frames.map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  const bytes = new TextEncoder().encode(text)
  return {
    ok: true,
    status: 200,
    headers: { get: () => '' },
    body: { getReader() { let sent = false; return { async read() { if (sent) return { done: true, value: undefined }; sent = true; return { done: false, value: bytes } } } } },
    text: async () => text,
  }
}

/** 记录每个请求的 body */
function backend() {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url, method: init.method || 'GET', body })
    if (url.startsWith('/v1/models')) {
      return json(200, { models: [{ id: 'real-a', name: 'Real A' }], faux: false, fauxModelId: null, user: { username: 'dev' }, stale: false })
    }
    if (url === '/v1/chat/stream') {
      return sse([
        { event: 'run_start', data: { runId: 'r1' } },
        { event: 'text', data: { text: 'ok' } },
        { event: 'final', data: { text: 'ok' } },
      ])
    }
    return json(200, { ok: true })
  }
  return calls
}

async function embedPage() {
  const calls = backend()
  cells.clear()
  cells.set('ap.devUsername', 'dev')
  Object.assign(state, {
    health: { llmMode: 'db', authMode: 'dev', features: { memory: false, runResume: false, artifacts: false } },
    features: { memory: false, runResume: false, artifacts: false },
    models: [{ id: 'real-a', name: 'Real A' }],
    modelId: 'real-a',
    modelMode: 'real',
    modelNeedsReselect: false,
    user: { username: 'dev' },
    account: { username: 'dev' },
    needLogin: false,
    projectId: '',
    agentId: 'market_a_0123456789ab',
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
    embed: true,
    targetAgentId: 'market_a_0123456789ab',
    targetStatus: 'available',
    marketAgents: [{ id: 'market_a_0123456789ab' }],
    agents: [],
  })
  // 建立页面身份（currentModelIdentity 要求它），否则发送会被身份校验拦下
  await loadModels()
  state.modelId = 'real-a'
  state.modelMode = 'real'
  state.modelNeedsReselect = false
  return calls
}

const posts = (calls) => calls.filter((call) => call.method === 'POST' && call.url === '/v1/chat/stream')

test('内嵌页发消息：请求体带 embed=1 与市场 ID', async () => {
  const calls = await embedPage()
  state.draft = '你好'
  await send()
  const posted = posts(calls)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].body.embed, 1)
  assert.equal(posted[0].body.agentId, 'market_a_0123456789ab')
})

test('内嵌页提交 GenUI 表单：请求体同样带 embed=1', async () => {
  const calls = await embedPage()
  const block = { interactionId: 'card', status: 'pending', fields: [{ name: 'topic', type: 'string' }] }
  const result = await submitGenuiAnswer(block, { topic: '保留的输入' })
  const posted = posts(calls)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].body.embed, 1, '表单提交也是内嵌的一轮')
  assert.equal(posted[0].body.agentId, 'market_a_0123456789ab')
  assert.deepEqual(posted[0].body.genuiAnswer, { interactionId: 'card', values: { topic: '保留的输入' } })
  assert.equal(result.ok, true)
})

test('非内嵌页：不带 embed', async () => {
  const calls = await embedPage()
  state.embed = false
  state.draft = '普通对话'
  await send()
  const posted = posts(calls)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].body.embed, undefined)
})
