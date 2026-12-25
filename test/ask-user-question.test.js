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

  async function setup({ genuiEnabled = true, allowUsers = [], agents = null } = {}) {
    root = await mkdtemp(path.join(tmpdir(), 'ap-ask-'))
    config = {
      dataDir: root,
      auth: { mode: 'dev' },
      memory: { enabled: false, capture: false },
      projects: { enabled: false },
      agents: { enabled: Boolean(agents) },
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
      ...(agents ? { agents } : {}),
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

  test('跨协议提交被拒：genuiAnswer 不能消费提问，askAnswer 不能消费表单', async () => {
    await setup()
    // 直接落库两种记录（不经过模型），交叉提交都该被拒且记录保持 pending
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'aq_cross', kind: 'ask-question', title: '提问', questions: QUESTIONS } })
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'gi_cross', kind: 'clarification', title: '表单', fields: [{ name: 'x', label: 'X', type: 'string', required: true }] } })

    // 用表单协议消费提问
    const formToAsk = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: 'aq_cross', values: {} } })
    assert.equal(formToAsk.status, 400)
    assert.equal(formToAsk.json.details.code, 'invalid_values')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'aq_cross' })).status, 'pending', '提问不被表单协议消费')

    // 表单协议也不能取消提问
    const cancelAsk = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: 'aq_cross', cancelled: true } })
    assert.equal(cancelAsk.status, 400)
    assert.equal(cancelAsk.json.details.code, 'invalid_values')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'aq_cross' })).status, 'pending', '提问不被表单协议取消')

    // 用提问协议作答表单
    const askToForm = await postStream({ sessionKey: 's1', askAnswer: { interactionId: 'gi_cross', answers: {} } })
    assert.equal(askToForm.status, 400)
    assert.equal(askToForm.json.details.code, 'invalid_values')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'gi_cross' })).status, 'pending', '表单不被提问协议消费')

    // 跨协议跳过也不行
    const cancelCross = await postStream({ sessionKey: 's1', askAnswer: { interactionId: 'gi_cross', cancelled: true } })
    assert.equal(cancelCross.status, 400)
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'gi_cross' })).status, 'pending')
  })

  test('同一轮同时带 genuiAnswer 与 askAnswer：400，两个交互都不消费', async () => {
    await setup()
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'aq_both', kind: 'ask-question', title: '提问', questions: QUESTIONS } })
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'gi_both', kind: 'clarification', title: '表单', fields: [{ name: 'x', label: 'X', type: 'string', required: true }] } })

    // 两侧都必须是合法值：旧实现会真的把 gi_both 消费成 submitted 再报 400，
    // 下面的 pending 断言才会失败（values:{} 会在 validateValues 就被拦下，测不出 P1-2）
    const res = await postStream({
      sessionKey: 's1', prompt: '一起提交',
      genuiAnswer: { interactionId: 'gi_both', values: { x: 'ok' } },
      askAnswer: { interactionId: 'aq_both', answers: { format: { selected: ['PDF'], other: '' }, scope: { selected: ['本部门'], other: '' } } },
    })
    assert.equal(res.status, 400)
    assert.equal(res.json.details.code, 'invalid_values')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'aq_both' })).status, 'pending', '互斥校验在消费之前：提问保持 pending')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'gi_both' })).status, 'pending', '互斥校验在消费之前：表单保持 pending')
  })

  test('双 answer 同发：一个合法一个非法也在消费前 400，两个都不消费', async () => {
    await setup()
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'aq_both2', kind: 'ask-question', title: '提问', questions: QUESTIONS } })
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'gi_both2', kind: 'clarification', title: '表单', fields: [{ name: 'x', label: 'X', type: 'string', required: true }] } })

    const res = await postStream({
      sessionKey: 's1', prompt: '一起提交',
      genuiAnswer: { interactionId: 'gi_both2', values: { x: 'ok' } },
      askAnswer: { interactionId: 'aq_both2', answers: {} },
    })
    assert.equal(res.status, 400)
    assert.equal(res.json.details.code, 'invalid_values')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'aq_both2' })).status, 'pending')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'gi_both2' })).status, 'pending')
  })

  test('多选「其他」与选项互斥：同填被拒，提问保持 pending', async () => {
    await setup()
    const multiQuestions = [{ id: 'm', header: '多选', question: '选哪些？', options: [{ label: 'A' }, { label: 'B' }], multiSelect: true }]
    await genuiStore.create({ username: 'zhangsan', sessionKey: 's1', interaction: { interactionId: 'aq_multi', kind: 'ask-question', title: '多选', questions: multiQuestions } })

    const res = await postStream({ sessionKey: 's1', askAnswer: { interactionId: 'aq_multi', answers: { m: { selected: ['A'], other: '还要 C' } } } })
    assert.equal(res.status, 400)
    assert.equal(res.json.details.code, 'invalid_values')
    assert.ok(res.json.details.fieldErrors.m, '互斥错误按题目 id 返回')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: 'aq_multi' })).status, 'pending')
  })

  test('智能体工具白名单：未勾选主动提问不注册、提示段不注入；勾选才注册', async () => {
    const agentTools = (tools) => ({
      enabled: true,
      resolveForRun: async ({ agentId }) => (agentId === 'ag1'
        ? { id: agentId, version: 1, name: '绑定助手', tools, skills: [] }
        : null),
    })
    await setup({ agents: agentTools(['render_ui']) })
    const { seenPrompts } = scriptModel([
      () => askCall({ questions: QUESTIONS }),
      () => fauxAssistantMessage('好的'),
    ])
    const off = await postStream({ prompt: 'go', sessionKey: 's1', agentId: 'ag1' })
    assert.equal(off.status, 200)
    assert.equal(off.frames.filter((f) => f.event === 'ask').length, 0, '白名单不含 ask_user_question 就不注册')
    assert.ok(!seenPrompts.some((prompt) => prompt.includes('主动提问')), '提示段不注入')

    await server.close({ timeoutMs: 1000 })
    await rm(root, { recursive: true, force: true })
    await setup({ agents: agentTools(['render_ui', 'ask_user_question']) })
    scriptModel([
      () => askCall({ questions: QUESTIONS }),
      () => fauxAssistantMessage('好的'),
    ])
    const on = await postStream({ prompt: 'go', sessionKey: 's1', agentId: 'ag1' })
    assert.equal(on.status, 200)
    assert.equal(on.frames.filter((f) => f.event === 'ask').length, 1, '勾选后注册')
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
    assert.equal(validateAskPayload({ questions: [{ id: 'signing_key', header: 'h', question: 'q', options: [{ label: 'A' }, { label: 'B' }] }] }).ok, false, '敏感 id（snake_case 合法格式）')
    assert.equal(validateAskPayload({ questions: [{ id: 'a', header: 'h', question: 'q', options: [{ label: 'token' }, { label: 'B' }] }] }).ok, false, '敏感选项')
    // camelCase 凭据名与 GenUI 字段名同一判据（isSensitiveName）
    assert.equal(validateAskPayload({ questions: [{ id: 'a', header: 'h', question: 'q', options: [{ label: 'signingKey' }, { label: 'B' }] }] }).ok, false, 'camelCase 凭据选项')
    assert.equal(validateAskPayload({ questions: [{ id: 'a', header: 'h', question: 'q', options: [{ label: 'publicKey' }, { label: 'B' }] }] }).ok, false, 'camelCase publicKey')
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
    assert.equal(validateAskAnswers(questions, { a: { selected: ['X'], other: '还要别的' } }).ok, false, '选项与其他互斥')
    // 类型不符显式拒绝，不静默归一化成空值
    assert.equal(validateAskAnswers(questions, { a: { selected: 'A', other: 'B' } }).ok, false, 'selected 非数组')
    assert.equal(validateAskAnswers(questions, { a: { selected: 'X' } }).ok, false, 'selected 非数组（无 other）')
    assert.equal(validateAskAnswers(questions, { a: { selected: [], other: 123 } }).ok, false, 'other 非字符串')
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

  test('信封校验：版本 / interactionId / status 缺一不可', async () => {
    const { validateAskInteraction } = await import('../shared/ask/questions.js')
    const full = { schemaVersion: 1, interactionId: 'aq_1', status: 'pending', questions: QUESTIONS }
    assert.equal(validateAskInteraction(full).ok, true)
    assert.equal(validateAskInteraction({ questions: QUESTIONS }).ok, false, '缺信封整体丢弃')
    assert.equal(validateAskInteraction({ ...full, schemaVersion: 2 }).ok, false, '版本不符')
    assert.equal(validateAskInteraction({ ...full, interactionId: '' }).ok, false, 'interactionId 空')
    assert.equal(validateAskInteraction({ ...full, status: 'weird' }).ok, false, 'status 未知')
  })

  test('信封守卫：events 不发 ask 帧、transcript 不挂 call.ask', async () => {
    const { toClientFrames } = await import('../src/agent/events.js')
    const frames = []
    const emit = (type, data) => frames.push({ type, data })
    toClientFrames({ type: 'tool_execution_end', result: { details: { ask: { questions: QUESTIONS } } } }, emit)
    assert.equal(frames.filter((f) => f.type === 'ask').length, 0, '信封不全的 details.ask 不 emit')
    const ask = { schemaVersion: 1, interactionId: 'aq_1', status: 'pending', questions: QUESTIONS }
    toClientFrames({ type: 'tool_execution_end', result: { details: { ask } } }, emit)
    assert.equal(frames.filter((f) => f.type === 'ask').length, 1, '完整信封正常 emit')

    const line = (obj) => `${JSON.stringify(obj)}\n`
    const jsonl = line({ type: 'session', version: 3, id: 's', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/w' })
      + line({ type: 'message', id: 'e1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: 'ask_user_question', arguments: {} }], timestamp: 1 } })
      + line({ type: 'message', id: 'e2', parentId: 'e1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'toolResult', toolCallId: 'c1', content: '', details: { ask: { questions: QUESTIONS } }, timestamp: 2 } })
    const { messages } = parseTranscript(jsonl)
    const call = messages.flatMap((m) => m.toolCalls || []).find((c) => c.toolName === 'ask_user_question')
    assert.ok(call, 'toolCall 本身在')
    assert.ok(!call.ask, '信封不全的 details.ask 不挂到 toolCall 上')
  })
})

describe('前端渲染结构（源码断言）', () => {
  test('提问条与输入框共存：不再 v-if/v-else 互斥', async () => {
    const { readFile } = await import('node:fs/promises')
    const page = await readFile(new URL('../web/src/pages/ChatPage.vue', import.meta.url), 'utf8')
    // 提问条单独 v-if；composer 不再是它的 v-else（互斥曾把输入框整个挤掉）
    assert.match(page, /<AskQuestionPanel v-if="pendingAsk" :block="pendingAsk" \/>/)
    assert.ok(!/<ChatComposer v-else/.test(page), 'composer 不再与提问条互斥')
    assert.match(page, /<template v-else>/, 'banner 之外提问条与 composer 同时渲染')
    // pendingAsk 只认 pending：跳过已提交/已跳过的块继续往前找
    assert.match(page, /if \(block\?\.type === 'ask' && block\.status === 'pending'\) return block/)
  })

  test('AskNote 把非法提问按失效展示并给出原因', async () => {
    const { readFile } = await import('node:fs/promises')
    const note = await readFile(new URL('../web/src/modules/ask/AskNote.vue', import.meta.url), 'utf8')
    assert.match(note, /invalid\.value \? 'invalidated'/, 'invalid 块不回落成 pending 文案')
    assert.match(note, /props\.block\?\.reason \|\| props\.block\?\.invalidReason/, '实时降级原因与事后失效原因都认')
  })

  test('AskQuestionPanel：选选项就清「其他」，单选多选都生效', async () => {
    const { readFile } = await import('node:fs/promises')
    const panel = await readFile(new URL('../web/src/modules/ask/AskQuestionPanel.vue', import.meta.url), 'utf8')
    const start = panel.indexOf('function toggle(question, label)')
    const body = panel.slice(start, panel.indexOf('\n}', start))
    const clearAt = body.indexOf("if (other[question.id]) other[question.id] = ''")
    assert.ok(clearAt > body.indexOf('list.push(label)'), '多选分支选中也清「其他」')
    assert.ok(clearAt > body.indexOf('? [] : [label]'), '单选分支选中也清「其他」')
  })
})

describe('前端守卫与管理台文案', () => {
  test('guard.checkAskPayload / checkAskStatus', async () => {
    const { checkAskPayload, checkAskStatus } = await import('../web/src/modules/ask/guard.js')
    const full = { schemaVersion: 1, interactionId: 'aq_1', status: 'pending', questions: QUESTIONS }
    assert.equal(checkAskPayload(full).ok, true)
    assert.equal(checkAskPayload({ ...full, interactionId: '' }).ok, false, '缺 interactionId')
    assert.equal(checkAskPayload({ ...full, schemaVersion: 2 }).ok, false, '版本不符')
    assert.equal(checkAskPayload({ ...full, status: 'weird' }).ok, false, 'status 未知')
    assert.equal(checkAskStatus(full).interactive, true)
    assert.equal(checkAskStatus({ status: 'submitted' }).interactive, false)
    assert.equal(checkAskStatus({}).ok, false)
  })

  test('管理台 genui 设置文案覆盖表单 / 提问', async () => {
    const { readFile } = await import('node:fs/promises')
    const store = await readFile(new URL('../src/settings/store.js', import.meta.url), 'utf8')
    assert.match(store, /Agent 结构化交互（表单 \/ 提问）开关/)
    assert.match(store, /结构化交互 username 白名单/)
    assert.ok(!store.includes('GenUI 结构化表单开关'))
    const panel = await readFile(new URL('../web/src/modules/admin/SettingsPanel.vue', import.meta.url), 'utf8')
    assert.match(panel, /'genui\.enabled': 'Agent 结构化交互（表单 \/ 提问）'/)
    assert.match(panel, /'genui\.allow_users': '结构化交互用户白名单'/)
  })
})
