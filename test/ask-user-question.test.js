/**
 * 主动提问（ask_user_question）最小闭环：提问 → 展示数据 → 回答 → 服务端校验
 * → 下一轮 Agent 消费 → 历史 overlay。
 *
 * 用真的 pi AgentSession（faux provider）+ 真的 run-service + 真的 HTTP 路由，
 * 只有会话/存储替身（与 genui.test.js 同一套）。证明的是数据层链路打通：
 *
 *   ask_user_question → details 落 JSONL → ask 帧 → 历史 overlay(pending)
 *     → /v1/chat/stream {askAnswer} → 校验/一次性消费 → transcript 用户消息
 *     → 模型下一轮真的收到 answers → 历史 overlay(submitted)
 *
 * 外加：非法答案可修复、跳过、重复提交只消费一次、跨用户 404、跨会话 403、
 * 开关关闭不注册工具、定时任务不注册工具、非法载荷不产生提问。
 */
import { test, describe, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { registerFauxProvider, fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt } from '@earendil-works/pi-ai/compat'

import { createRunService } from '../src/agent/run-service.js'
import { createRunRegistry } from '../src/agent/run-registry.js'
import { createGenuiStore } from '../src/genui/store.js'
import { createServer } from '../src/http/server.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'
import { parseTranscript } from '../src/sessions/transcript.js'
import { TITLE_PROMPT } from '../src/sessions/title.js'

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent } }
const testStorage = createMemoryStorage()
beforeEach(() => testStorage.reset())

let faux
before(() => {
  faux = registerFauxProvider({
    api: 'openai-completions',
    provider: 'ap-gateway',
    models: [{ id: 'test-model', name: 'test', contextWindow: 100000, maxTokens: 4096 }],
    tokensPerSecond: 100000,
  })
})
after(() => faux?.unregister())

function fakeSandbox() {
  return {
    mode: 'http',
    async exec() { return { exitCode: 0, stdout: '', stderr: '' } },
    async release() {},
  }
}

const QUESTIONS = [
  {
    id: 'format',
    header: '输出格式',
    question: '这份周报要用什么格式交付？',
    options: [
      { label: 'PDF', description: '适合直接发出去' },
      { label: 'Markdown', description: '方便继续编辑' },
    ],
  },
  {
    id: 'scope',
    header: '统计范围',
    question: '统计到哪一层？',
    options: [{ label: '本部门' }, { label: '全公司' }],
    multiSelect: false,
  },
]

/** 一个脚本化的假模型：按队列返回，并记下模型真正看到的 user 文本与系统提示 */
function scriptModel(script) {
  const seenUsers = []
  const seenPrompts = []
  const responder = (context) => {
    faux.appendResponses([responder])
    for (const message of context.messages || []) {
      if (message.role !== 'user') continue
      const text = typeof message.content === 'string'
        ? message.content
        : (message.content || []).map((part) => part.text || '').join('')
      seenUsers.push(text)
    }
    const prompt = getCurrentSystemPrompt(context.messages)
    if (prompt) seenPrompts.push(prompt)
    if (prompt === TITLE_PROMPT) return fauxAssistantMessage('测试标题')
    const next = script.shift()
    return next ? next(context) : fauxAssistantMessage('好的')
  }
  faux.setResponses([responder])
  return { seenUsers, seenPrompts }
}

const askCall = (params) => fauxAssistantMessage([fauxToolCall('ask_user_question', params)], { stopReason: 'toolUse' })

describe('主动提问闭环', () => {
  let root
  let sessions
  let genuiStore
  let registry
  let runService
  let config
  let server
  let base

  async function setup({ genuiEnabled = true, allowUsers = [] } = {}) {
    root = await mkdtemp(path.join(tmpdir(), 'ap-ask-'))
    config = {
      dataDir: root,
      auth: { mode: 'dev' },
      memory: { enabled: false, capture: false },
      projects: { enabled: false },
      agents: { enabled: false },
      cron: { enabled: false },
      limits: { maxConcurrentRuns: 8, maxRunsPerUser: 2, runTimeoutMs: 30000 },
      skills: { dirs: [], libsDir: '' },
      sandbox: { mode: 'http' },
      llm: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, extraPatterns: [] } },
      genui: { enabled: genuiEnabled, allowUsers },
    }
    sessions = createMemorySessionStore(testStorage)
    genuiStore = createGenuiStore({ storage: testStorage, logger: silent })
    registry = createRunRegistry()
    runService = createRunService({
      config, logger: silent, store: sessions, sandbox: fakeSandbox(),
      broker: { getLlmAccess: async () => ({ models: [{ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' }], apiKey: 'k' }) },
      metrics: { recordRun() {} },
      registry,
      genuiStore,
    })
    server = createServer({
      config, logger: silent,
      identity: { resolve: async (req) => ({ username: req.headers['x-username'] || 'zhangsan', credential: '' }) },
      broker: { getLlmAccess: async () => ({ models: [] }) },
      runService, store: sessions, metrics: { snapshot: () => ({}) },
      genuiStore,
    })
    await server.listen(0)
    base = `http://127.0.0.1:${server.server.address().port}`
  }

  afterEach(async () => {
    await server?.close({ timeoutMs: 1000 })
    await rm(root, { recursive: true, force: true })
  })

  /** 跑一轮，收 SSE 帧；返回 [{event, data, id}] */
  async function postStream(body, username = 'zhangsan') {
    const response = await fetch(`${base}/v1/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': username },
      body: JSON.stringify(body),
    })
    if (response.status !== 200) return { status: response.status, json: await response.json() }
    const text = await response.text()
    const frames = []
    for (const chunk of text.split('\n\n')) {
      const lines = chunk.split('\n')
      const event = lines.find((l) => l.startsWith('event:'))?.slice(6).trim()
      const id = Number(lines.find((l) => l.startsWith('id:'))?.slice(3).trim() || 0)
      const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
      if (event) frames.push({ event, id, data: JSON.parse(data) })
    }
    return { status: 200, frames }
  }

  test('提问 → 展示 → 作答 → 校验 → 下一轮模型消费（全链路）', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => askCall({ questions: QUESTIONS }),
      () => fauxAssistantMessage('收到，我按这个格式出。'),
    ])

    // 1. 第一轮：模型调 ask_user_question
    const first = await postStream({ prompt: '帮我出周报', sessionKey: 's1' })
    assert.equal(first.status, 200)
    const askFrames = first.frames.filter((f) => f.event === 'ask')
    assert.equal(askFrames.length, 1)
    const ask = askFrames[0].data
    assert.equal(ask.schemaVersion, 1)
    assert.equal(ask.status, 'pending')
    assert.equal(ask.questions.length, 2)
    assert.equal(ask.questions[0].id, 'format')
    assert.ok(ask.interactionId.startsWith('aq_'))
    assert.ok(askFrames[0].id > 0, 'ask 帧走 run-registry 的 seq，重连可重放')

    // 2. 历史：提问处于 pending，题目完整
    const hist1 = await (await fetch(`${base}/v1/sessions/s1`, { headers: { 'X-Username': 'zhangsan' } })).json()
    const card = hist1.messages.flatMap((m) => m.toolCalls || []).find((c) => c.ask)
    assert.equal(card.ask.status, 'pending')
    assert.equal(card.ask.interactionId, ask.interactionId)
    assert.equal(card.ask.questions.length, 2)

    // 3. 非法答案：400 + 按题目 id 的 fieldErrors，提问仍 pending（不消费）
    const bad = await postStream({
      sessionKey: 's1',
      askAnswer: { interactionId: ask.interactionId, answers: { format: { selected: ['不存在的选项'], other: '' } } },
    })
    assert.equal(bad.status, 400)
    assert.equal(bad.json.details.code, 'invalid_values')
    assert.ok(bad.json.details.fieldErrors.format)
    assert.ok(bad.json.details.fieldErrors.scope, '没答的题也要报错')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: ask.interactionId })).status, 'pending')

    // 4. 合法作答 → 200 SSE，模型下一轮真的收到 answers
    const answers = { format: { selected: ['PDF'], other: '' }, scope: { selected: ['本部门'], other: '' } }
    const good = await postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, answers } })
    assert.equal(good.status, 200)
    assert.ok(good.frames.some((f) => f.event === 'final'))
    const answerMessage = seenUsers.find((text) => text.includes('askAnswer'))
    assert.ok(answerMessage, '模型下一轮收到 askAnswer 用户消息')
    const parsedAnswer = JSON.parse(answerMessage)
    assert.equal(parsedAnswer.askAnswer.interactionId, ask.interactionId)
    assert.deepEqual(parsedAnswer.askAnswer.answers, answers)

    // 5. 历史：已提交，带只读的答案摘要；控制项不渲染成用户气泡
    const hist2 = await (await fetch(`${base}/v1/sessions/s1`, { headers: { 'X-Username': 'zhangsan' } })).json()
    const submitted = hist2.messages.flatMap((m) => m.toolCalls || []).find((c) => c.ask?.interactionId === ask.interactionId)
    assert.equal(submitted.ask.status, 'submitted')
    assert.deepEqual(submitted.ask.submittedAnswers.format, { selected: ['PDF'], other: '' })
    assert.ok(hist2.messages.some((m) => m.askAnswer?.interactionId === ask.interactionId))
    assert.ok(!hist2.messages.some((m) => m.role === 'user' && String(m.text).includes('askAnswer')), '控制项不渲染成普通用户文本')

    // 6. 重复提交 → 409，只消费一次
    const again = await postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, answers } })
    assert.equal(again.status, 409)
    assert.equal(again.json.details.code, 'interaction_consumed')
    assert.equal(seenUsers.filter((text) => text.includes('askAnswer')).length, 1, '只消费一次')
  })

  test('「其他（自行填写）」可以作答，且不与选项混用', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => askCall({ questions: [QUESTIONS[0]] }),
      () => fauxAssistantMessage('好。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const ask = first.frames.find((f) => f.event === 'ask').data
    const answers = { format: { selected: [], other: '直接发给我 Excel 就行' } }
    const good = await postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, answers } })
    assert.equal(good.status, 200)
    const parsed = JSON.parse(seenUsers.find((text) => text.includes('askAnswer')))
    assert.equal(parsed.askAnswer.answers.format.other, '直接发给我 Excel 就行')
  })

  test('跳过：模型收到 cancelled，历史标记 cancelled，且不再弹同一组问题', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => askCall({ questions: QUESTIONS }),
      () => fauxAssistantMessage('好的，你随时补充。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const ask = first.frames.find((f) => f.event === 'ask').data

    const cancelled = await postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, cancelled: true } })
    assert.equal(cancelled.status, 200)
    const parsed = JSON.parse(seenUsers.find((text) => text.includes('askAnswer')))
    assert.deepEqual(parsed.askAnswer, { interactionId: ask.interactionId, cancelled: true })

    const hist = await (await fetch(`${base}/v1/sessions/s1`, { headers: { 'X-Username': 'zhangsan' } })).json()
    const card = hist.messages.flatMap((m) => m.toolCalls || []).find((c) => c.ask?.interactionId === ask.interactionId)
    assert.equal(card.ask.status, 'cancelled')
    assert.equal(card.ask.cancelled, true)

    // 跳过之后不能再提交
    const again = await postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, cancelled: true } })
    assert.equal(again.status, 409)
    assert.equal(again.json.details.code, 'interaction_consumed')
  })

  test('跨用户/跨会话/不存在 → 404 或 403，且不影响原提问', async () => {
    await setup()
    scriptModel([() => askCall({ questions: QUESTIONS })])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const ask = first.frames.find((f) => f.event === 'ask').data
    const answers = { format: { selected: ['PDF'], other: '' }, scope: { selected: ['本部门'], other: '' } }

    const other = await postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, answers } }, 'lisi')
    assert.equal(other.status, 404)
    assert.equal(other.json.details.code, 'interaction_not_found')

    const wrongSession = await postStream({ sessionKey: 's2', askAnswer: { interactionId: ask.interactionId, answers } })
    assert.equal(wrongSession.status, 403)
    assert.equal(wrongSession.json.details.code, 'forbidden')

    const missing = await postStream({ sessionKey: 's1', askAnswer: { interactionId: 'aq_missing', answers } })
    assert.equal(missing.status, 404)

    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: ask.interactionId })).status, 'pending')
  })

  test('并发重复作答：只有一个赢家', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => askCall({ questions: QUESTIONS }),
      () => fauxAssistantMessage('ok'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const ask = first.frames.find((f) => f.event === 'ask').data
    const answers = { format: { selected: ['PDF'], other: '' }, scope: { selected: ['本部门'], other: '' } }

    const results = await Promise.all([1, 2, 3].map(() =>
      postStream({ sessionKey: 's1', askAnswer: { interactionId: ask.interactionId, answers } })))
    assert.equal(results.filter((r) => r.status === 200).length, 1)
    assert.equal(results.filter((r) => r.status === 409).length, 2)
    assert.equal(seenUsers.filter((text) => text.includes('askAnswer')).length, 1)
  })

  test('开关关闭：不注册提问工具、askAnswer 被拒；灰度只放行名单内用户', async () => {
    await setup({ genuiEnabled: false })
    const { seenPrompts } = scriptModel([() => fauxAssistantMessage('普通回答')])
    const off = await postStream({ prompt: 'hi', sessionKey: 's1' })
    assert.equal(off.status, 200)
    assert.equal(off.frames.filter((f) => f.event === 'ask').length, 0)
    assert.ok(!seenPrompts.some((prompt) => prompt.includes('主动提问')), '开关关掉时系统提示里没有提问说明段')

    const rejected = await postStream({ sessionKey: 's1', askAnswer: { interactionId: 'aq_x', answers: {} } })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.json.details.code, 'ask_disabled')

    await server.close({ timeoutMs: 1000 })
    await rm(root, { recursive: true, force: true })
    await setup({ genuiEnabled: true, allowUsers: ['lisi'] })
    const blocked = await postStream({ sessionKey: 's1', askAnswer: { interactionId: 'aq_x', answers: {} } }, 'zhangsan')
    assert.equal(blocked.status, 400)
    assert.equal(blocked.json.details.code, 'ask_disabled')
  })

  test('定时任务来源：不注册提问工具（没有人坐在输入框前）', async () => {
    await setup()
    const { seenPrompts } = scriptModel([() => fauxAssistantMessage('定时任务的输出')])
    await runService.execute({
      subject: { username: 'zhangsan', credential: '', source: 'cron' },
      sessionKey: 'cron-s', prompt: '定时跑一下',
    })
    assert.ok(!seenPrompts.some((prompt) => prompt.includes('主动提问')), 'cron 来源的系统提示里没有提问说明段')
  })

  test('非法载荷：不产生提问，工具回 ok:false 让模型自己改', async () => {
    await setup()
    scriptModel([
      () => askCall({ questions: [{ id: 'Bad Id', header: 'x', question: '?', options: [{ label: 'A' }] }] }),
      () => fauxAssistantMessage('那我换个问法。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    assert.equal(first.frames.filter((f) => f.event === 'ask').length, 0)
    const result = first.frames.find((f) => f.event === 'tool_result')
    assert.match(result.data.preview, /invalid_questions/)
  })

  test('断线续接：重连重放同一份 ask 帧，不触发任何提交', async () => {
    await setup()
    scriptModel([() => askCall({ questions: QUESTIONS })])
    const frames = []
    const result = await runService.execute({
      subject: { username: 'zhangsan', credential: '' },
      sessionKey: 's1', prompt: 'go',
      onFrame: (type, data, seq) => frames.push({ type, data, seq }),
    })
    const original = frames.find((f) => f.type === 'ask')
    assert.ok(original)
    const sub = runService.attach({ runId: result.runId, username: 'zhangsan', from: 0, listener: () => {} })
    const replayed = sub.replay.find((f) => f.type === 'ask')
    assert.deepEqual(replayed.data, original.data, '重放的是同一份完整提问载荷')
    assert.equal(replayed.seq, original.seq)
    sub.unsubscribe()
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: original.data.interactionId })).status, 'pending')
  })
})

describe('管理台入口与纯函数', () => {
  test('管理台能勾到「主动提问」，且面板提示里提到它', async () => {
    const { TOOL_LABELS, TOOL_ICONS } = await import('../web/src/modules/chat/tools.js')
    assert.equal(TOOL_LABELS.ask_user_question, '主动提问')
    assert.ok(TOOL_ICONS.ask_user_question, 'ask_user_question 必须有图标，否则卡片上留空位')
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(new URL('../web/src/modules/panels/components/AgentPanel.vue', import.meta.url), 'utf8')
    assert.match(source, /主动提问/)
  })
})

describe('提问载荷与 transcript 纯函数', () => {
  test('载荷校验：题数、选项数、id、重复选项、敏感词', async () => {
    const { validateAskPayload } = await import('../shared/ask/questions.js')
    const ok = validateAskPayload({ questions: QUESTIONS })
    assert.equal(ok.ok, true)
    assert.equal(ok.questions.length, 2)

    assert.equal(validateAskPayload({ questions: [] }).ok, false)
    assert.equal(validateAskPayload({ questions: Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, header: 'h', question: 'q', options: [{ label: 'A' }, { label: 'B' }] })) }).ok, false)
    assert.equal(validateAskPayload({ questions: [{ id: 'a', header: 'h', question: 'q', options: [{ label: 'A' }] }] }).ok, false, '选项少于 2 个')
    assert.equal(validateAskPayload({ questions: [{ id: 'Bad', header: 'h', question: 'q', options: [{ label: 'A' }, { label: 'B' }] }] }).ok, false)
    assert.equal(validateAskPayload({ questions: [{ id: 'a', header: 'h', question: 'q', options: [{ label: 'A' }, { label: 'A' }] }] }).ok, false, '选项重复')
    assert.equal(validateAskPayload({ questions: [{ id: 'password', header: 'h', question: 'q', options: [{ label: 'A' }, { label: 'B' }] }] }).ok, false, '敏感 id')
    assert.equal(validateAskPayload({ questions: [{ id: 'a', header: 'h', question: 'q', options: [{ label: 'token' }, { label: 'B' }] }] }).ok, false, '敏感选项')
  })

  test('答案校验：必须有选项或其他、必须在选项范围内、单选只能一个', async () => {
    const { validateAskAnswers } = await import('../shared/ask/questions.js')
    const questions = [{ id: 'a', options: [{ label: 'X' }, { label: 'Y' }], multiSelect: false }]
    assert.equal(validateAskAnswers(questions, { a: { selected: ['X'], other: '' } }).ok, true)
    assert.equal(validateAskAnswers(questions, { a: { selected: [], other: '随便写' } }).ok, true)
    assert.equal(validateAskAnswers(questions, { a: { selected: [], other: '' } }).ok, false)
    assert.equal(validateAskAnswers(questions, { a: { selected: ['Z'], other: '' } }).ok, false)
    assert.equal(validateAskAnswers(questions, { a: { selected: ['X', 'Y'], other: '' } }).ok, false)
    assert.equal(validateAskAnswers(questions, { b: { selected: ['X'], other: '' } }).ok, false)
  })

  test('parseTranscript 识别 askAnswer 控制项，不把它当普通用户文本', () => {
    const line = (obj) => `${JSON.stringify(obj)}\n`
    const jsonl = line({ type: 'session', version: 3, id: 's', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/w' })
      + line({ type: 'custom', customType: 'ap.askAnswer', data: { interactionId: 'aq_1' } })
      + line({ type: 'message', id: 'e1', parentId: null, timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '{"askAnswer":{"interactionId":"aq_1","answers":{"a":{"selected":["X"],"other":""}}}}', timestamp: 1 } })
    const { messages } = parseTranscript(jsonl)
    assert.equal(messages.length, 1)
    assert.equal(messages[0].askAnswer.interactionId, 'aq_1')
    assert.ok(!messages[0].text.includes('askAnswer'))
  })
})
