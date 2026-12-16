/**
 * 断线重连在**浏览器那一侧**的两条硬约定。
 *
 *   1. SSE 的 `id:` 要被解析出来并交给上层 —— 它是断点。从前这一行是被忽略的
 *      （没有任何东西需要它），忽略着也完全看不出问题：流照常渲染，只是断线
 *      之后没有任何东西能说明"我看到第几帧了"。
 *   2. 重连走的是 **GET /v1/runs/:id/events**，不是再 POST 一次 /v1/chat/stream。
 *      写错的代价很具体：一次网络抖动 = 又跑一轮 = 又烧一份 token，
 *      而且用户会看到同一个问题被回答两遍。
 *
 * 这两条服务端全对也照样会坏，所以钉在这儿。
 */
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadSessionRun, resumeOffset } from '../web/src/lib/resume-offset.js'

const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/src')
const api = await import(pathToFileURL(path.join(webSrc, 'lib/api.js')).href)

/** 把若干帧拼成一段 SSE 正文，并包成一个能被 fetch 返回的响应 */
function sseResponse(frames, { ok = true, status = 200 } = {}) {
  const text = frames.map(({ id, event, data }) => (
    `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  )).join('')
  const bytes = new TextEncoder().encode(text)
  return {
    ok,
    status,
    body: {
      getReader() {
        let sent = false
        return {
          async read() {
            if (sent) return { done: true, value: undefined }
            sent = true
            return { done: false, value: bytes }
          },
        }
      },
    },
    text: async () => text,
  }
}

let calls
let originalFetch
let originalLocalStorage
let originalPerformance

beforeEach(() => {
  calls = []
  originalFetch = globalThis.fetch
  originalLocalStorage = globalThis.localStorage
  originalPerformance = globalThis.performance
  // api.js 只在**调用**时碰这两个，所以替身可以很薄
  globalThis.localStorage = { getItem: () => '', setItem() {}, removeItem() {} }
  if (!globalThis.performance) globalThis.performance = { now: () => 0 }
})

afterEach(() => {
  globalThis.fetch = originalFetch
  globalThis.localStorage = originalLocalStorage
  globalThis.performance = originalPerformance
})

test('旧历史不循环接截断流，仅新断点允许重接', async () => {
  const run = { runId: 'new', sessionKey: 's', done: false, truncated: true, lastSeq: 20 }
  const detail = { checkpoint: { runId: 'old', seq: 6 } }
  const source = { getSession: async () => detail, runs: async () => ({ runs: [run] }) }
  const load = gap => loadSessionRun(source, 's', true, () => true, gap)
  assert.equal((await load()).run, undefined)
  detail.checkpoint = { runId: 'new', seq: 10 }
  assert.equal((await load({ runId: 'new', seq: 10 })).run, undefined)
  assert.equal((await load({ runId: 'new', seq: 9 })).run, run)
})

for (const cancel of [false, true]) test(`表单 cancel=${cancel}：断网、5xx 查询状态，run_start 后不重发`, async () => {
  globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({}) }
  const { state } = await import('../web/src/stores/state.js')
  const { submitGenuiAnswer, cancelGenuiInteraction } = await import('../web/src/stores/chat.js')
  state.activeKey = 's'
  const block = { interactionId: 'g', status: 'pending', fields: [{ name: 'tags', type: 'string[]' }] }
  const send = () => cancel ? cancelGenuiInteraction(block) : submitGenuiAnswer(block, { tags: ['x'.repeat(500)] })
  let posts = 0, reads = 0, resumes = 0
  const { loadModels } = await import('../web/src/stores/models.js')
  const models = () => globalThis.Response.json({ user: { username: 'dev' }, models: [{ id: 'test' }], faux: false, fauxModelId: null })
  globalThis.fetch = async url => {
    if (url.startsWith('/v1/models')) return models()
    if (url.endsWith('/chat/stream')) {
      posts++
      if (posts === 1) throw new TypeError('offline')
      if (posts === 2) return new globalThis.Response('{}', { status: 503 })
      const start = { event: 'run_start', data: { runId: 'r' } }
      if (posts === 3) return sseResponse([start, { event: 'error', data: { genuiOutcome: 'rolled_back', message: 'save failed' } }])
      if (posts === 4) {
        state.features.runResume = true
        return sseResponse([start])
      }
      if (posts === 5) return sseResponse([start, { event: 'error', data: { genuiOutcome: 'unconfirmed', message: 'db offline' } }])
      return sseResponse([start, { event: 'final', data: {} }])
    }
    if (url.includes('/runs/r/events')) {
      resumes++
      state.features.runResume = false
      return globalThis.Response.json({ message: 'run gone' }, { status: 404 })
    }
    if (url.endsWith('/sessions/s')) {
      reads++
      const genui = posts === 5 ? { ...block, status: cancel ? 'cancelled' : 'submitted', unconfirmed: true } : block
      return globalThis.Response.json({ messages: [{ toolCalls: [{ genui }] }] })
    }
    return globalThis.Response.json({ sessions: [] })
  }
  assert.equal(await loadModels(), true)
  for (let i = 0; i < 4; i++) {
    assert.equal((await send()).ok, false)
    assert.equal(block.status, 'pending')
  }
  assert.equal((await send()).ok, false)
  assert.equal(block.unconfirmed, true)
  assert.equal(block.status, cancel ? 'cancelled' : 'submitted')
  assert.equal((await send()).ok, false)
  // 下一次打开历史，预留已回滚。
  Object.assign(block, { status: 'pending', unconfirmed: false })
  assert.equal((await send()).ok, true)
  assert.equal(block.status, cancel ? 'cancelled' : 'submitted')
  if (!cancel) assert.equal(block.submittedValues.tags, 'x'.repeat(199) + '…')
  assert.equal((await send()).ok, false)
  assert.deepEqual([posts, reads, resumes], [6, 4, 1])
  const unknown = { ...block, status: 'pending' }
  globalThis.fetch = async url => {
    if (url.startsWith('/v1/models')) return models()
    if (url.endsWith('/chat/stream')) throw new TypeError('lost after acceptance')
    return globalThis.Response.json({ sessions: [], messages: [{ toolCalls: [{ genui: block }] }] })
  }
  await (cancel ? cancelGenuiInteraction(unknown) : submitGenuiAnswer(unknown, {}))
  assert.equal(unknown.status, block.status)
  assert.deepEqual(unknown.submittedValues, block.submittedValues)
  const loser = { ...block, status: 'pending' }
  const previousFetch = globalThis.fetch
  globalThis.fetch = async url => url.endsWith('/chat/stream')
    ? globalThis.Response.json({ message: '稍后重试', details: { code: 'run_busy' } }, { status: 409 })
    : previousFetch(url)
  assert.equal((await (cancel ? cancelGenuiInteraction(loser) : submitGenuiAnswer(loser, {}))).code, 'busy')
  assert.equal(loser.status, 'pending')
  globalThis.fetch = previousFetch
  const executed = { ...block, status: 'pending' }
  block.executed = true
  const result = await (cancel ? cancelGenuiInteraction(executed) : submitGenuiAnswer(executed, {}))
  assert.equal(result.code, 'rejected')
  assert.equal(executed.executed, true)
  assert.equal(executed.status, block.status)
  const { resumeActiveRun } = await import('../web/src/stores/chat.js')
  state.turns = [{ blocks: [{ type: 'genui', ...block, unconfirmed: true }] }]
  globalThis.fetch = async url => {
    if (url.includes('/runs/')) return sseResponse([{ event: 'error', data: { genuiOutcome: 'rolled_back', interactionId: 'g' } }])
    return globalThis.Response.json({ sessions: [], messages: [{ toolCalls: [{ genui: { interactionId: 'g', status: 'pending' } }] }] })
  }
  await resumeActiveRun({ runId: 'r', sessionKey: 's' })
  assert.equal(state.turns[0].blocks[0].status, 'pending')
  assert.equal(state.turns[0].blocks[0].submittedValues, undefined)
  assert.equal(state.turns[0].blocks[0].unconfirmed, false)
  assert.equal(state.turns[0].blocks[0].executed, false)
})

test('刷新接流时没有卡片，回滚后补回超窗作品卡，不重复或替换已有消息', async () => {
  globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({}) }
  const { state } = await import('../web/src/stores/state.js')
  const { resumeActiveRun } = await import('../web/src/stores/chat.js')
  state.activeKey = 'window'
  state.turns = [{ role: 'user', text: '保留正文' }]
  const genui = { interactionId: 'old', kind: 'artifact-config', status: 'pending' }
  globalThis.fetch = async url => {
    if (url.includes('/runs/')) return sseResponse([{ event: 'error', data: { genuiOutcome: 'rolled_back', message: '写入失败' } }])
    if (url.endsWith('/sessions/window')) return globalThis.Response.json({ messages: [
      { role: 'assistant', toolCalls: [{ toolName: 'render_ui', genui }] },
      ...Array.from({ length: 400 }, () => ({ role: 'user', text: '历史' })),
    ] })
    return globalThis.Response.json({ sessions: [] })
  }
  for (let i = 0; i < 2; i++) {
    await resumeActiveRun({ runId: 'r', sessionKey: 'window' })
    const cards = state.turns.flatMap(turn => turn.blocks || []).filter(block => block.type === 'genui')
    assert.deepEqual(cards.map(card => [card.interactionId, card.status]), [['old', 'pending']])
    assert.equal(state.turns[1].text, '保留正文')
    assert.equal(state.turns.at(-1).error, '写入失败')
  }
})

describe('首轮刷新', () => {
  const run = { sessionKey: 'chat', runId: 'r', done: false, lastSeq: 8 }
  const missing = Object.assign(new Error('missing'), { status: 404 })
  const absent = async () => { throw missing }
  const load = (runs, getSession = absent, current = () => true) =>
    loadSessionRun({ getSession, runs: async () => ({ runs }) }, 'chat', true, current)

  test('未落库时只接唯一匹配的活动流，不猜其它会话或重放已结束的流', async () => {
    const result = await load([run])
    assert.equal(result.run.runId, 'r')
    assert.equal(resumeOffset(result.run, result.detail?.checkpoint), 0)
    for (const runs of [[], [{ ...run, sessionKey: 'other' }], [{ ...run, done: true }],
      [{ ...run, truncated: true }], [run, { ...run, runId: 'other' }]]) {
      await assert.rejects(load(runs), missing)
    }
  })

  test('查询间刚结束时重读历史；已有断点只续尾帧', async () => {
    const stored = { checkpoint: { runId: 'r', seq: 7 }, messages: [{ text: '完成' }] }
    for (const initial of [null, { checkpoint: { runId: 'old', seq: 7 } }]) {
      let reads = 0
      const result = await load([{ ...run, done: true }], async () => ++reads === 1 ? initial || absent() : stored)
      assert.deepEqual(result, { detail: stored })
      assert.equal(reads, 2)
    }
    const result = await load([run], async () => stored)
    assert.equal(resumeOffset(result.run, result.detail.checkpoint), 7)
  })

  test('查询期间切换会话后不启动迟到的活动流', async () => {
    let active = true
    const result = await loadSessionRun({ getSession: absent, runs: async () => {
      active = false
      return { runs: [run] }
    } }, 'chat', true, () => active)
    assert.equal(result.run, undefined)
  })
})
describe('SSE 断点', () => {
  test('id: 那一行会被解析出来，作为第三个参数交给上层', async () => {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init?.method })
      return sseResponse([
        { id: 7, event: 'run_start', data: { runId: 'r1' } },
        { id: 8, event: 'text', data: { delta: '你' } },
        { id: 9, event: 'final', data: { text: '你好' } },
      ])
    }

    const seen = []
    await api.streamChat({ prompt: 'hi', sessionKey: 's1' }, (type, data, seq) => seen.push([type, seq]))

    assert.deepEqual(seen, [['run_start', 7], ['text', 8], ['final', 9]])
  })

  test('没有 id: 的帧回 0，而不是 NaN —— 上层拿它当断点会一路传到服务端', async () => {
    globalThis.fetch = async () => sseResponse([{ event: 'text', data: { delta: 'x' } }])

    const seen = []
    await api.streamChat({ prompt: 'hi', sessionKey: 's1' }, (type, data, seq) => seen.push(seq))

    assert.deepEqual(seen, [0])
  })
})

describe('resumeRun', () => {
  test('走 GET /v1/runs/:id/events，并把断点带在 from 上', async () => {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init?.method })
      return sseResponse([{ id: 12, event: 'final', data: { text: '接上了' } }])
    }

    await api.resumeRun({ runId: 'run_abc', from: 11 }, () => {})

    assert.equal(calls.length, 1)
    assert.equal(calls[0].method, 'GET', '必须是 GET —— POST 会变成又跑一轮')
    assert.equal(calls[0].url, '/v1/runs/run_abc/events?from=11')
  })

  test('runId 会被转义 —— 别让它拼出一条别的路径', async () => {
    globalThis.fetch = async (url) => {
      calls.push({ url })
      return sseResponse([])
    }

    await api.resumeRun({ runId: 'a/../b', from: 0 }, () => {})
    assert.equal(calls[0].url, '/v1/runs/a%2F..%2Fb/events?from=0')
  })

  test('接回来的帧与新发起的走同一套解析（含 id）', async () => {
    globalThis.fetch = async () => sseResponse([
      { id: 5, event: 'text', data: { delta: 'a' } },
      { id: 6, event: 'final', data: { text: 'a' } },
    ])

    const seen = []
    await api.resumeRun({ runId: 'r1', from: 4 }, (type, data, seq) => seen.push([type, seq]))
    assert.deepEqual(seen, [['text', 5], ['final', 6]])
  })

  test('run 没了时抛的是带 status 的 ApiError —— 上层据此决定别再重试', async () => {
    globalThis.fetch = async () => ({
      ok: false,
      status: 404,
      body: null,
      // toApiError 会读 x-request-id / x-trace-id，真实的 Response 一定有 headers
      headers: { get: () => '' },
      text: async () => JSON.stringify({ error: 'NOT_FOUND', message: 'run 不存在或已过期' }),
    })

    await assert.rejects(
      () => api.resumeRun({ runId: 'gone', from: 0 }, () => {}),
      (error) => {
        assert.ok(error instanceof api.ApiError)
        assert.equal(error.status, 404)
        return true
      },
    )
  })
})
