/**
 * GenUI 最小闭环：生成 → 展示数据 → 提交 → 服务端校验 → 下一轮 Agent 消费。
 *
 * 用真的 pi AgentSession（faux provider）+ 真的 run-service + 真的 HTTP 路由，
 * 只有会话/存储替身（与 agent-run.test.js 同一套）。证明的是数据层链路打通：
 *
 *   render_ui → details 落 JSONL → genui 帧 → 历史 overlay(pending)
 *     → /v1/chat/stream {genuiAnswer} → 校验/一次性消费 → transcript 用户消息
 *     → 模型下一轮真的收到 values → 历史 overlay(submitted)
 *
 * 外加：非法值可修复、重复提交只消费一次、跨用户 404、取消、schema 变化拒绝、
 * 技能停用拒绝、开关关闭、断线重连重放同一份 genui 帧。
 */
import { test, describe, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { registerFauxProvider, fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt } from '@earendil-works/pi-ai/compat'

import { createRunService } from '../src/agent/run-service.js'
import { createRunRegistry } from '../src/agent/run-registry.js'
import { createGenuiStore } from '../src/genui/store.js'
import { createServer } from '../src/http/server.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'
import { buildModel } from '../src/models/model-factory.js'
import { parseTranscript } from '../src/sessions/transcript.js'
import { TITLE_PROMPT } from '../src/sessions/title.js'

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent } }
const testStorage = createMemoryStorage()
beforeEach(() => testStorage.reset())

let faux
let model
before(() => {
  faux = registerFauxProvider({
    api: 'openai-completions',
    provider: 'ap-gateway',
    models: [{ id: 'test-model', name: 'test', contextWindow: 100000, maxTokens: 4096 }],
    tokensPerSecond: 100000,
  })
  model = buildModel({ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' })
  model.provider = faux.getModel().provider
  model.api = faux.getModel().api
})
after(() => faux?.unregister())

function fakeSandbox() {
  return {
    mode: 'http',
    async exec() { return { exitCode: 0, stdout: '', stderr: '' } },
    async release() {},
  }
}

const VALID_FIELDS = [
  { name: 'topic', label: '主题', type: 'string', required: true, maxLength: 40, default: '周报' },
  { name: 'tone', label: '语气', type: 'enum', required: true, enum: ['formal', 'casual'] },
  { name: 'channels', label: '渠道', type: 'string[]', required: false, enum: ['email', 'im'] },
]

/** 一个脚本化的假模型：按队列返回，并把每次请求里模型真正看到的 user 文本记下来 */
function scriptModel(script) {
  const seenUsers = []
  const responder = (context) => {
    faux.appendResponses([responder])
    for (const message of context.messages || []) {
      if (message.role !== 'user') continue
      const text = typeof message.content === 'string'
        ? message.content
        : (message.content || []).map((part) => part.text || '').join('')
      seenUsers.push(text)
    }
    if (getCurrentSystemPrompt(context.messages) === TITLE_PROMPT) return fauxAssistantMessage('测试标题')
    const next = script.shift()
    return next ? next(context) : fauxAssistantMessage('好的')
  }
  faux.setResponses([responder])
  return { seenUsers }
}

/** 造一个带 ui.schema.json 的技能目录 */
async function makeSkills(root, { schema = null } = {}) {
  const dir = path.join(root, 'skills')
  const skillDir = path.join(dir, 'weekly-report')
  await mkdir(skillDir, { recursive: true })
  await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: weekly-report\ndescription: 周报\n---\n\n# 周报\n')
  if (schema) await writeFile(path.join(skillDir, 'ui.schema.json'), JSON.stringify(schema))
  return dir
}

const SKILL_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  title: '周报参数',
  properties: {
    period: { type: 'string', title: '周期', enum: ['week', 'month'], default: 'week' },
    includeCharts: { type: 'boolean', title: '包含图表', default: true },
    note: { type: 'string', title: '备注', maxLength: 100 },
  },
  required: ['period'],
}

describe('GenUI 闭环', () => {
  let root
  let sessions
  let genuiStore
  let registry
  let runService
  let config
  let server
  let base

  async function setup({ genuiEnabled = true, allowUsers = [], skillSchema = SKILL_SCHEMA } = {}) {
    root = await mkdtemp(path.join(tmpdir(), 'ap-genui-'))
    const skillDir = await makeSkills(root, { schema: skillSchema })
    config = {
      dataDir: root,
      auth: { mode: 'dev' },
      memory: { enabled: false, capture: false },
      projects: { enabled: false },
      agents: { enabled: false },
      cron: { enabled: false },
      limits: { maxConcurrentRuns: 8, maxRunsPerUser: 2, runTimeoutMs: 30000 },
      skills: { dirs: [skillDir], libsDir: '' },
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

  const renderUiCall = (params) => fauxAssistantMessage([fauxToolCall('render_ui', params)], { stopReason: 'toolUse' })

  test('生成 → 展示 → 提交 → 校验 → 下一轮模型消费（全链路）', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => renderUiCall({ kind: 'clarification', title: '确认周报', fields: VALID_FIELDS }),
      () => fauxAssistantMessage('收到你的选择。'),
    ])

    // 1. 第一轮：模型调 render_ui
    const first = await postStream({ prompt: '帮我写周报', sessionKey: 's1' })
    assert.equal(first.status, 200)
    const genuiFrames = first.frames.filter((f) => f.event === 'genui')
    assert.equal(genuiFrames.length, 1)
    const genui = genuiFrames[0].data
    assert.equal(genui.schemaVersion, 1)
    assert.equal(genui.kind, 'clarification')
    assert.equal(genui.fields.length, 3)
    assert.equal(genui.spec.root, 'root')
    assert.ok(genui.interactionId.startsWith('gi_'))
    assert.ok(genuiFrames[0].id > 0, 'genui 帧走 run-registry 的 seq，重连可重放')

    // tool_result.preview 是截断的文本，但 genui 帧是完整结构（独立于 preview）
    const toolResult = first.frames.find((f) => f.event === 'tool_result')
    assert.ok(toolResult.data.preview.length <= 4000)

    // 2. 历史：卡片处于 pending，带完整 fields 与 spec
    const hist1 = await (await fetch(`${base}/v1/sessions/s1`, { headers: { 'X-Username': 'zhangsan' } })).json()
    const card = hist1.messages.flatMap((m) => m.toolCalls || []).find((c) => c.genui)
    assert.equal(card.genui.status, 'pending')
    assert.equal(card.genui.interactionId, genui.interactionId)
    assert.equal(card.genui.spec.elements.root.type, 'GenFieldset')
    assert.equal(hist1.genui.enabled, true)

    // 3. 非法值：400 + 可修复 fieldErrors，交互仍 pending（不消费）
    const bad = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, values: { topic: '', tone: 'nope' } } })
    assert.equal(bad.status, 400)
    assert.equal(bad.json.details.code, 'invalid_values')
    assert.ok(bad.json.details.fieldErrors.topic)
    assert.ok(bad.json.details.fieldErrors.tone)
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'pending')

    // 4. 合法提交 → 200 SSE，模型下一轮真的收到 values
    const good = await postStream({
      sessionKey: 's1',
      genuiAnswer: { interactionId: genui.interactionId, values: { topic: '月报', tone: 'formal', channels: ['email'] } },
    })
    assert.equal(good.status, 200)
    assert.ok(good.frames.some((f) => f.event === 'final'))
    const answerMessage = seenUsers.find((text) => text.includes('genuiAnswer'))
    assert.ok(answerMessage, '模型下一轮收到 genuiAnswer 用户消息')
    const parsedAnswer = JSON.parse(answerMessage)
    assert.equal(parsedAnswer.genuiAnswer.interactionId, genui.interactionId)
    assert.deepEqual(parsedAnswer.genuiAnswer.values, { topic: '月报', tone: 'formal', channels: ['email'] })

    // 5. 历史：已提交，带截断的只读值；transcript 里有结构化控制项（不渲染成普通文本）
    const hist2 = await (await fetch(`${base}/v1/sessions/s1`, { headers: { 'X-Username': 'zhangsan' } })).json()
    const submitted = hist2.messages.flatMap((m) => m.toolCalls || []).find((c) => c.genui?.interactionId === genui.interactionId)
    assert.equal(submitted.genui.status, 'submitted')
    assert.deepEqual(submitted.genui.submittedValues, { topic: '月报', tone: 'formal', channels: 'email' })
    const answerMsg = hist2.messages.find((m) => m.genuiAnswer?.interactionId === genui.interactionId)
    assert.ok(answerMsg, '提交在 transcript 里以结构化控制项存在')
    assert.deepEqual(answerMsg.genuiAnswer.values, { topic: '月报', tone: 'formal', channels: ['email'] })

    // 6. 重复提交：409 interaction_consumed，不再产生第二轮业务执行
    const again = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, values: { topic: 'x', tone: 'formal' } } })
    assert.equal(again.status, 409)
    assert.equal(again.json.details.code, 'interaction_consumed')
    assert.equal(seenUsers.filter((text) => text.includes('genuiAnswer')).length, 1, '只消费一次')
  })

  test('跨用户/跨会话/不存在 → 404 或 403，且不影响原交互', async () => {
    await setup()
    scriptModel([() => renderUiCall({ kind: 'clarification', title: '确认', fields: VALID_FIELDS })])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const genui = first.frames.find((f) => f.event === 'genui').data

    // 另一个用户猜 interactionId
    const other = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, values: { topic: 'a', tone: 'formal' } } }, 'lisi')
    assert.equal(other.status, 404)
    assert.equal(other.json.details.code, 'interaction_not_found')

    // 同一用户但另一条会话
    const wrongSession = await postStream({ sessionKey: 's2', genuiAnswer: { interactionId: genui.interactionId, values: { topic: 'a', tone: 'formal' } } })
    assert.equal(wrongSession.status, 403)
    assert.equal(wrongSession.json.details.code, 'forbidden')

    // 不存在的 id
    const missing = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: 'gi_missing', values: { topic: 'a', tone: 'formal' } } })
    assert.equal(missing.status, 404)

    // 原交互仍 pending，本主可以正常提交
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'pending')
  })

  test('取消：只追加一条 cancelled 控制项，模型收到 cancelled，不再弹同一表单', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => renderUiCall({ kind: 'clarification', title: '确认', fields: VALID_FIELDS }),
      () => fauxAssistantMessage('好的，缺的信息你随时补充。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const genui = first.frames.find((f) => f.event === 'genui').data

    const cancelled = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, cancelled: true } })
    assert.equal(cancelled.status, 200)
    const answerMessage = seenUsers.find((text) => text.includes('genuiAnswer'))
    assert.deepEqual(JSON.parse(answerMessage).genuiAnswer, { interactionId: genui.interactionId, cancelled: true })

    // 历史：cancelled，且取消控制项在 transcript 里是可识别结构（不是普通文本）
    const hist = await (await fetch(`${base}/v1/sessions/s1`, { headers: { 'X-Username': 'zhangsan' } })).json()
    const card = hist.messages.flatMap((m) => m.toolCalls || []).find((c) => c.genui?.interactionId === genui.interactionId)
    assert.equal(card.genui.status, 'cancelled')
    assert.equal(card.genui.cancelled, true)
    assert.ok(hist.messages.some((m) => m.genuiAnswer?.cancelled === true))
    assert.ok(!hist.messages.some((m) => m.role === 'user' && String(m.text).includes('genuiAnswer')), '控制项不渲染成普通用户文本')

    // 取消后再次提交/取消：409
    const again = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, cancelled: true } })
    assert.equal(again.status, 409)
    assert.equal(again.json.details.code, 'interaction_consumed')
  })

  test('并发重复提交：只有一个赢家，业务只执行一次', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => renderUiCall({ kind: 'clarification', title: '确认', fields: VALID_FIELDS }),
      () => fauxAssistantMessage('ok'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's1' })
    const genui = first.frames.find((f) => f.event === 'genui').data
    const values = { topic: 'a', tone: 'formal' }

    const results = await Promise.all([1, 2, 3].map(() =>
      postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, values } })))
    const ok = results.filter((r) => r.status === 200)
    const rejected = results.filter((r) => r.status === 409)
    assert.equal(ok.length, 1)
    assert.equal(rejected.length, 2)
    assert.equal(seenUsers.filter((text) => text.includes('genuiAnswer')).length, 1)
  })

  test('技能预填可修改，续接生成表单的原 run 时按已提交展示', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => renderUiCall({ kind: 'skill-params', title: '周报参数', skillName: 'weekly-report' }),
    ])
    const first = await postStream({ prompt: '用周报技能', sessionKey: 'weekly' })
    const card = first.frames.find((f) => f.event === 'genui')
    assert.equal(card.data.spec.state.values.period, 'week')
    assert.equal(card.data.spec.state.values.includeCharts, true)
    const values = { period: 'month', includeCharts: false, note: '修改' }
    const answer = { interactionId: card.data.interactionId, values }
    assert.equal((await postStream({ sessionKey: 'weekly', genuiAnswer: answer })).status, 200)
    assert.deepEqual(JSON.parse(seenUsers.find((text) => text.includes('genuiAnswer'))).genuiAnswer, answer)
    const { runId } = first.frames.find((f) => f.event === 'run_start').data
    const replay = await fetch(`${base}/v1/runs/${runId}/events?from=${card.id - 1}`, { headers: { 'X-Username': 'zhangsan' } })
    const chunk = (await replay.text()).split('\n\n')[0]
    assert.ok(chunk.startsWith(`id: ${card.id}\nevent: genui\n`))
    const restored = JSON.parse(chunk.split('data: ')[1])
    assert.equal(restored.status, 'submitted')
    assert.deepEqual(restored.submittedValues, values)
  })

  test('skill-params：字段来自 ui.schema.json；schema 变化后提交被拒并置 invalidated', async () => {
    await setup()
    const { seenUsers } = scriptModel([
      () => renderUiCall({ kind: 'skill-params', title: '周报参数', skillName: 'weekly-report' }),
    ])
    const first = await postStream({ prompt: '用周报技能', sessionKey: 's1' })
    const genui = first.frames.find((f) => f.event === 'genui')?.data
    assert.ok(genui, 'skill-params 生成了 genui 帧')
    assert.deepEqual(genui.fields.map((f) => f.name), ['period', 'includeCharts', 'note'])
    assert.equal(genui.fields[0].type, 'enum')

    // 模型不能自己编 fields：skill-params 带 fields 直接被拒绝（不创建交互）
    scriptModel([
      () => renderUiCall({ kind: 'skill-params', title: '参数', skillName: 'weekly-report', fields: VALID_FIELDS }),
    ])
    const forged = await postStream({ prompt: '再试', sessionKey: 's2' })
    assert.equal(forged.frames.filter((f) => f.event === 'genui').length, 0)
    const forgedResult = forged.frames.find((f) => f.event === 'tool_result')
    assert.match(forgedResult.data.preview, /不要传 fields/)

    // 改技能声明 → hash 变化 → 旧 interaction 提交拒绝
    const skillDir = path.join(root, 'skills', 'weekly-report')
    await writeFile(path.join(skillDir, 'ui.schema.json'), JSON.stringify({
      ...SKILL_SCHEMA,
      properties: { ...SKILL_SCHEMA.properties, note: { type: 'string', title: '备注', maxLength: 200 } },
    }))
    const stale = await postStream({
      sessionKey: 's1',
      genuiAnswer: { interactionId: genui.interactionId, values: { period: 'week', includeCharts: true, note: '' } },
    })
    assert.equal(stale.status, 409)
    assert.equal(stale.json.details.code, 'schema_changed')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'invalidated')
    assert.equal(seenUsers.filter((text) => text.includes('genuiAnswer')).length, 0)
  })

  for (const name of ['key', 'signingKey', 'encryption_key']) test(`澄清不能收集 ${name}`, async () => {
    await setup()
    scriptModel([() => renderUiCall({ kind: 'clarification', title: '输入', fields: [
      { name, label: '密钥', type: 'string', required: true },
    ] })])
    const first = await postStream({ prompt: 'go', sessionKey: 'key' })
    assert.ok(!first.frames.some(f => f.event === 'genui'))
    assert.match(first.frames.find(f => f.event === 'tool_result').data.preview, /invalid_fields/)
  })

  for (const name of ['key', 'signingKey', 'encryption_key']) test(`技能不能收集 ${name}`, async () => {
    await setup({
      skillSchema: {
        type: 'object', additionalProperties: false,
        properties: { [name]: { type: 'string', title: '密钥' } },
        required: [],
      },
    })
    scriptModel([
      () => renderUiCall({ kind: 'skill-params', title: '参数', skillName: 'weekly-report' }),
      () => fauxAssistantMessage('旧路径继续'),
    ])
    const first = await postStream({ prompt: '用周报技能', sessionKey: 's1' })
    assert.equal(first.frames.filter((f) => f.event === 'genui').length, 0)
    assert.match(first.frames.find((f) => f.event === 'tool_result').data.preview, /invalid_skill_schema/)
  })

  test('skill 无 ui.schema.json → 不生成 GenUI；render_ui 拒绝；旧行为不变', async () => {
    await setup({ skillSchema: null })
    scriptModel([
      () => renderUiCall({ kind: 'skill-params', title: '参数', skillName: 'weekly-report' }),
      () => fauxAssistantMessage('按旧方式继续'),
    ])
    const first = await postStream({ prompt: '用周报技能', sessionKey: 's1' })
    assert.equal(first.frames.filter((f) => f.event === 'genui').length, 0)
    const toolResult = first.frames.find((f) => f.event === 'tool_result')
    assert.match(toolResult.data.preview, /skill_has_no_ui_schema/)
  })

  test('开关默认关闭：不注册 render_ui、genuiAnswer 被拒；灰度只放行名单内用户', async () => {
    await setup({ genuiEnabled: false })
    scriptModel([() => fauxAssistantMessage('普通回答')])
    const off = await postStream({ prompt: 'hi', sessionKey: 's1' })
    assert.equal(off.status, 200)
    assert.equal(off.frames.filter((f) => f.event === 'genui').length, 0)
    const rejected = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: 'gi_x', values: {} } })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.json.details.code, 'genui_disabled')

    await server.close({ timeoutMs: 1000 })
    await rm(root, { recursive: true, force: true })
    await setup({ genuiEnabled: true, allowUsers: ['lisi'] })
    const blocked = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: 'gi_x', values: {} } }, 'zhangsan')
    assert.equal(blocked.status, 400)
    assert.equal(blocked.json.details.code, 'genui_disabled')
  })

  test('断线续接：重连重放同一份完整 genui 帧（含 spec），不触发任何提交', async () => {
    await setup()
    // 用 run-service 直接跑，拿到 runId 后 attach 重放（HTTP 重连端点同一份 registry）
    const { seenUsers } = scriptModel([
      () => renderUiCall({ kind: 'clarification', title: '确认', fields: VALID_FIELDS }),
    ])
    const frames = []
    const result = await runService.execute({
      subject: { username: 'zhangsan', credential: '' },
      sessionKey: 's1', prompt: 'go',
      onFrame: (type, data, seq) => frames.push({ type, data, seq }),
    })
    const original = frames.find((f) => f.type === 'genui')
    assert.ok(original)
    // 重连：从 0 开始重放（与 GET /v1/runs/:id/events?from=0 同一调用）
    const sub = runService.attach({
      runId: result.runId, username: 'zhangsan', from: 0,
      listener: () => {},
    })
    const replayedGenui = sub.replay.find((f) => f.type === 'genui')
    assert.deepEqual(replayedGenui.data, original.data, '重放的是同一份完整 genui 载荷')
    assert.equal(replayedGenui.seq, original.seq)
    sub.unsubscribe()
    // 重放不消费交互、不触发提交
    assert.equal(seenUsers.filter((text) => text.includes('genuiAnswer')).length, 0)
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: original.data.interactionId })).status, 'pending')
  })
})

describe('genui 载荷与 transcript 纯函数', () => {
  test('非法技能声明与澄清敏感字段都在出卡前拒绝', async () => {
    const { parseSkillUiSchema } = await import('../src/genui/skills.js')
    const { buildInteraction } = await import('../shared/genui/catalog.js')
    for (const change of [
      { required: null }, { properties: { key: { type: 'string' } }, required: [] },
      { properties: { n: { type: 'integer', enum: [1, 1.5] } }, required: [] },
      { properties: { s: { type: 'string', pattern: '[', default: 'abc' } }, required: [] },
    ]) {
      const result = parseSkillUiSchema(JSON.stringify({ ...SKILL_SCHEMA, ...change }))
      assert.equal(result.ok, false)
      assert.ok(result.errors.length)
    }
    const form = { interactionId: 'gi_test', kind: 'clarification', title: '确认' }
    assert.equal(buildInteraction({ ...form, fields: [{ name: 'key', type: 'string', label: 'key', required: false }] }).ok, false)
    const numeric = buildInteraction({ ...form, fields: [{ name: 'entry', type: 'enum', label: 'entry', required: true, enum: [1, 2] }] })
    assert.equal(numeric.genui.spec.elements.field_0.type, 'GenRadioGroup')
    assert.equal(numeric.genui.spec.elements.field_0.props.options[1].value, 2)
  })
  test('preview 截断不影响 details：6000 字符 genui 仍完整', async () => {
    const big = {
      schemaVersion: 1, interactionId: 'gi_big', kind: 'clarification', title: '大表单',
      fields: Array.from({ length: 20 }, (_, i) => ({ name: `f${i}`, label: `字段${i}`, type: 'string', required: false, description: 'x'.repeat(250) })),
    }
    const { validateInteraction } = await import('../shared/genui/fields.js')
    assert.equal(validateInteraction(big).ok, true)
    assert.ok(JSON.stringify({ genui: big }).length > 4000, `len=${JSON.stringify({ genui: big }).length}`)
  })

  test('parseTranscript 识别 genuiAnswer 控制项，不把它当普通用户文本', () => {
    const line = (obj) => `${JSON.stringify(obj)}\n`
    const jsonl = line({ type: 'session', version: 3, id: 's', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/w' })
      + line({ type: 'custom', customType: 'ap.genuiAnswer', data: { interactionId: 'gi_1' } })
      + line({ type: 'message', id: 'e1', parentId: null, timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'user', content: '{"genuiAnswer":{"interactionId":"gi_1","values":{"a":"x"}}}', timestamp: 1 } })
    const { messages } = parseTranscript(jsonl)
    assert.equal(messages.length, 1)
    assert.deepEqual(messages[0].genuiAnswer, { interactionId: 'gi_1', values: { a: 'x' } })
    assert.ok(!messages[0].text.includes('genuiAnswer'))
  })
})
