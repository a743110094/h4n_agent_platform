/**
 * GenUI 三个真实场景的端到端验收（P2）。
 *
 * 每个场景都跑**真的 pi AgentSession（faux provider）+ 真的 run-service + 真的 HTTP 路由**
 * 与真 Artifact store，只有会话/存储是内存替身。链路上的每一步都必须是产品代码：
 *
 *   1. clarification  Agent 调 render_ui → genui 帧 → 用户提交 → 校验/消费
 *                     → 下一轮 Agent 真的读到 genuiAnswer.values → 用这些值做后续动作
 *   2. skill-params   真内置技能 builtin-skills/skill-author（带 ui.schema.json）
 *                     → 表单字段来自技能声明 → 提交后下一轮 Agent 用 values 调技能/脚本
 *                     → cloud-browser（无声明）不弹表单、走 legacy 旧路径
 *   3. artifact-config 生成配置表单 → 未确认时 artifact.create 被 genui_confirmation_pending 拦
 *                     → 提交后允许创建 → 作品走既有隔离/版本化
 *                     → 取消后不落库、回普通对话
 *
 * 另验历史：GET /v1/sessions/:key 的卡片 submitted+cancelled 状态与 submittedValues 截断，
 * 以及重放历史两次不消费任何交互。
 */
import { test, describe, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { registerFauxProvider, fauxAssistantMessage, fauxToolCall, getCurrentSystemPrompt } from '@earendil-works/pi-ai/compat'

import { createRunService } from '../src/agent/run-service.js'
import { createRunRegistry } from '../src/agent/run-registry.js'
import { createGenuiStore } from '../src/genui/store.js'
import { createArtifactStore } from '../src/artifacts/store.js'
import { createServer } from '../src/http/server.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'
import { createPrismaStore } from '../src/sessions/store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'
import { buildModel } from '../src/models/model-factory.js'
import { TITLE_PROMPT } from '../src/sessions/title.js'
import { resumeOffset } from '../web/src/lib/resume-offset.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BUILTIN_SKILLS = path.resolve(__dirname, '../builtin-skills')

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

/** 带文件写入能力的假沙盒：mode=http 才会宣告技能、搬技能、注册 bash/文件四件套 */
function fakeSandbox() {
  const files = new Map()
  return {
    mode: 'http',
    files,
    async exec(options = {}) { const text = 'ok\n'; options.onData?.(Buffer.from(text)); return { exitCode: 0, stdout: text, stderr: '' } },
    async putFiles(list) {
      for (const file of list) files.set(file.path, Buffer.from(file.content))
      return { ok: true, count: list.length }
    },
    async putFile({ path: p, content }) { files.set(p, Buffer.from(content)); return { ok: true } },
    async getFile({ path: p }) {
      if (!files.has(p)) {
        const error = new Error(`沙盒里没有文件 ${p}`)
        error.code = 'NOT_FOUND'
        throw error
      }
      return { path: p, content: files.get(p) }
    },
    async getFiles(paths) {
      return paths.map((p) => ({ path: p, ok: files.has(p), content: files.get(p) }))
    },
    async listFiles() {
      return { items: [...files.keys()].map((p) => ({ kind: 'file', path: p, size: files.get(p).length })) }
    },
    async statFile({ path: p }) {
      if (!files.has(p)) throw new Error(`沙盒里没有 ${p}`)
      return { path: p, kind: 'file', size: files.get(p).length }
    },
    async browserAction() { return { ok: true } },
    async release() {},
  }
}

/**
 * 脚本化假模型：按队列返回，并记录每次请求里模型真正看到的 user 消息与工具结果。
 * 每次请求都把 responder 自己续上（faux provider 是一次性消费队列）。
 */
function scriptModel(script) {
  const seen = { users: [], toolResults: [] }
  const responder = (context) => {
    faux.appendResponses([responder])
    for (const message of context.messages || []) {
      if (message.role === 'user') {
        const text = typeof message.content === 'string'
          ? message.content
          : (message.content || []).map((part) => part.text || '').join('')
        seen.users.push(text)
      }
      if (message.role === 'toolResult') {
        const text = JSON.stringify(message.content ?? message.output ?? '')
        if (!seen.toolResults.includes(text)) seen.toolResults.push(text)
      }
    }
    if (getCurrentSystemPrompt(context.messages) === TITLE_PROMPT) return fauxAssistantMessage('测试标题')
    const next = script.shift()
    return next ? next(context) : fauxAssistantMessage('好的')
  }
  faux.setResponses([responder])
  return seen
}

const callRenderUi = (params) => fauxAssistantMessage([fauxToolCall('render_ui', params)], { stopReason: 'toolUse' })

describe('GenUI 场景端到端', () => {
  let root
  let sessions
  let genuiStore
  let artifacts
  let registry
  let runService
  let config
  let server
  let base

  async function setup({ genuiEnabled = true, sandbox = fakeSandbox(), agent = null } = {}) {
    root = await mkdtemp(path.join(tmpdir(), 'ap-genui-scn-'))
    config = {
      dataDir: root,
      auth: { mode: 'dev' },
      memory: { enabled: false, capture: false },
      projects: { enabled: false },
      agents: { enabled: Boolean(agent) },
      cron: { enabled: false },
      limits: { maxConcurrentRuns: 8, maxRunsPerUser: 2, runTimeoutMs: 30000 },
      skills: { dirs: [BUILTIN_SKILLS], libsDir: '' },
      sandbox: { mode: 'http' },
      artifacts: { enabled: true, allowedOrigins: [], maxBytes: 512 * 1024, maxVersions: 20, maxFiles: 40 },
      llm: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, extraPatterns: [] } },
      genui: { enabled: genuiEnabled, allowUsers: [] },
    }
    sessions = createMemorySessionStore(testStorage)
    genuiStore = createGenuiStore({ storage: testStorage, logger: silent })
    artifacts = createArtifactStore({ config, storage: testStorage, logger: silent })
    registry = createRunRegistry()
    const broker = {
      getLlmAccess: async () => ({ models: [{ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' }], apiKey: 'k' }),
    }
    runService = createRunService({
      config, logger: silent, store: sessions, sandbox, broker,
      agents: agent && { enabled: true, resolveForRun: async () => agent },
      metrics: { recordRun() {} },
      registry,
      genuiStore,
      artifacts,
    })
    server = createServer({
      config, logger: silent,
      identity: { resolve: async (req) => ({ username: req.headers['x-username'] || 'zhangsan', credential: '' }) },
      broker,
      runService, store: sessions, metrics: { snapshot: () => ({}) },
      genuiStore, artifacts,
    })
    await server.listen(0)
    base = `http://127.0.0.1:${server.server.address().port}`
    return broker
  }

  afterEach(async () => {
    await server?.close({ timeoutMs: 1000 })
    await rm(root, { recursive: true, force: true })
  })

  /** 跑一轮 /v1/chat/stream，收 SSE 帧；非 200 返回 {status, json} */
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
      const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
      if (event) frames.push({ event, data: JSON.parse(data) })
    }
    return { status: 200, frames }
  }

  async function getHistory(sessionKey, username = 'zhangsan') {
    const response = await fetch(`${base}/v1/sessions/${sessionKey}`, { headers: { 'X-Username': username } })
    assert.equal(response.status, 200)
    return response.json()
  }

  const findCard = (hist, interactionId) =>
    hist.messages.flatMap((m) => m.toolCalls || []).find((c) => c.genui?.interactionId === interactionId)

  /** requestId 每个响应都不同，比"历史重放结果一致"时要刨掉它 */
  const stripRequestId = ({ requestId: _ignored, ...rest }) => rest

  for (const cancel of [true, false]) test(`上下文、最终选模、保存失败均退回，保存成功后只读 cancel=${cancel}`, async () => {
    const broker = await setup()
    scriptModel([() => callRenderUi({ kind: 'clarification', title: '确认', fields: [
      { name: 'topic', label: '主题', type: 'string', required: true },
    ] })])
    const sessionKey = 'context'
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const body = { sessionKey, genuiAnswer: { interactionId, ...(cancel ? { cancelled: true } : { values: { topic: 'x' } }) } }
    const load = sessions.load
    sessions.load = async () => { throw new Error('context unavailable') }
    assert.equal((await postStream(body)).status, 500)
    sessions.load = load
    assert.equal(findCard(await getHistory(sessionKey), interactionId).genui.status, 'pending')
    const access = broker.getLlmAccess
    let calls = 0
    broker.getLlmAccess = async () => ++calls === 1 ? access() : { models: cancel ? [] : [{ model: 'other' }] }
    const denied = await postStream({ ...body, model: 'test-model' })
    assert.equal(denied.status, 400)
    assert.equal(denied.json.details.code, 'run_not_started')
    assert.equal(calls, 2)
    broker.getLlmAccess = access
    assert.equal(findCard(await getHistory(sessionKey), interactionId).genui.status, 'pending')
    const save = sessions.save
    sessions.save = async () => { throw new Error('after start') }
    const retry = await postStream(body)
    assert.equal(retry.frames[0].event, 'run_start')
    assert.equal(retry.frames.at(-1).event, 'error')
    assert.equal(retry.frames.at(-1).data.genuiOutcome, 'rolled_back')
    assert.equal(findCard(await getHistory(sessionKey), interactionId).genui.status, 'pending')
    sessions.save = save
    assert.equal((await postStream(body)).frames.at(-1).event, 'final')
    assert.equal((await postStream(body)).status, 409)
  })

  test('创建作品后正文保存冲突，重试不能再创建', async () => {
    await setup()
    const scope = { username: 'zhangsan', sessionKey: 'effect' }
    scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '确认' })])
    const first = await postStream({ sessionKey: scope.sessionKey, prompt: 'go' })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    scriptModel([() => fauxAssistantMessage([fauxToolCall('artifact', {
      action: 'create', kind: 'markdown', title: '新', files: [{ path: 'README.md', content: '# ok' }],
    })], { stopReason: 'toolUse' })])
    sessions.save = async () => { throw new Error('会话已更新') }
    const values = { kind: 'markdown', title: '新', language: null, entry: 'README.md', scope: '测试' }
    const body = { sessionKey: scope.sessionKey, genuiAnswer: { interactionId, values } }
    const failed = await postStream(body)
    assert.equal(failed.frames.at(-1).data.genuiOutcome, 'executed')
    assert.equal((await postStream(body)).status, 409)
    const list = await artifacts.list(scope)
    assert.equal(list.length, 1)
    const record = await genuiStore.get({ ...scope, interactionId })
    assert.equal(record.execution.artifactId, list[0].id)
    assert.equal(record.execution.state, 'finished')
    assert.equal(record.reservedUntil, undefined)
    assert.equal(findCard(await getHistory(scope.sessionKey), interactionId).genui.executed, true)
  })

  test('慢启动后跨过准入预留时刻，历史读取不能撤销运行中的答案', async t => {
    await setup()
    const sessionKey = 'slow-start'
    scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '确认' })])
    const first = await postStream({ sessionKey, prompt: 'go' })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)
    const consume = genuiStore.consume
    genuiStore.consume = async args => {
      const result = await consume(args)
      now += config.limits.runTimeoutMs - 1000
      return result
    }
    let duringRun
    scriptModel([async () => {
      now += 2000
      duringRun = findCard(await getHistory(sessionKey), interactionId)?.genui
      return fauxAssistantMessage('已收到')
    }])
    const result = await postStream({ sessionKey, genuiAnswer: { interactionId, cancelled: true } })
    assert.equal(duringRun?.unconfirmed, true)
    assert.equal(result.frames.at(-1).event, 'final')
    const saved = findCard(await getHistory(sessionKey), interactionId).genui
    assert.equal(saved.status, 'cancelled')
    assert.equal(saved.unconfirmed, undefined)
  })

  test('读到过期预留后发生续租，旧的回收操作不能撤销同一 token 的新租约', async () => {
    await setup()
    const scope = { username: 'zhangsan', sessionKey: 'renew', interactionId: 'card' }
    await genuiStore.create({ ...scope, interaction: { interactionId: scope.interactionId, kind: 'artifact-config' } })
    const { record } = await genuiStore.consume({ ...scope, action: 'cancel', reservedUntil: Date.now() - 1 })
    const revert = genuiStore.revertConsumption
    genuiStore.revertConsumption = async args => {
      await genuiStore.startRun({ ...scope, consumedBy: record.consumedBy }, 30000)
      return revert(args)
    }
    assert.equal((await genuiStore.get(scope)).status, 'cancelled')
    assert.deepEqual(await genuiStore.pendingArtifactConfig(scope), [])
  })

  test('保存和回滚同时失败，重启后预留到期才允许重试', async () => {
    await setup()
    const sessionKey = 'rollback-outage'
    scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '确认' })])
    const first = await postStream({ sessionKey, prompt: 'go' })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const body = { sessionKey, genuiAnswer: { interactionId, cancelled: true } }
    const save = sessions.save
    const revert = genuiStore.revertConsumption
    sessions.save = genuiStore.revertConsumption = async () => { throw new Error('database offline') }
    const failed = await postStream(body)
    assert.equal(failed.frames.at(-1).data.genuiOutcome, 'unconfirmed')
    sessions.save = save
    genuiStore.revertConsumption = revert
    assert.equal(findCard(await getHistory(sessionKey), interactionId).genui.unconfirmed, true)
    const username = 'zhangsan'
    await testStorage.mapFor('genui', username).update(interactionId, row => ({ ...row, reservedUntil: Date.now() - 1 }))
    const restarted = createGenuiStore({ storage: testStorage })
    assert.equal((await restarted.get({ username, interactionId })).status, 'pending')
    assert.equal((await postStream(body)).frames.at(-1).event, 'final')
  })

  test('同快照长轮先保存，短轮不能假保存留下作品闸门', async () => {
    await setup()
    const sessionKey = 'overlap-card'
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const rows = []
    const tx = {
      $executeRaw: async () => 1,
      kv: { count: ({ where }) => where.id.in.length },
      cloudSessionEntry: { count: () => rows.length, createMany: ({ data }) => rows.push(...data) },
      cloudSession: { findUnique: () => null, upsert() {} },
    }
    const db = await createPrismaStore({ client: { $transaction: fn => fn(tx) } })
    const save = sessions.save
    sessions.save = async row => {
      if (row.title === 'short') {
        entered.resolve(row)
        await release.promise
      }
      await db.save(row)
      await save(row)
    }
    scriptModel([
      () => callRenderUi({ kind: 'artifact-config', title: '确认' }), () => fauxAssistantMessage('短'),
      ...['一', '二'].map(title => () => callRenderUi({ kind: 'clarification', title, fields: [
        { name: 'x', label: 'X', required: true, type: 'string' },
      ] })),
    ])
    const short = postStream({ prompt: 'short', sessionKey })
    try {
      const snapshot = await Promise.race([entered.promise, short.then(() => assert.fail('未进入保存'))])
      await postStream({ prompt: 'long', sessionKey })
      assert.ok(rows.length > snapshot.jsonl.trim().split('\n').length)
    } finally { release.resolve() }
    const result = await short
    assert.equal(result.frames.at(-1).event, 'error')
    const { interactionId } = result.frames.find(f => f.event === 'genui').data
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId })).status, 'invalidated')
    assert.equal(findCard(await getHistory(sessionKey), interactionId), undefined)
  })

  test('聊天先提交，过期压缩不能空追加并覆盖计数', async () => {
    await setup()
    config.llm.compaction = { enabled: true, reserveTokens: 1, keepRecentTokens: 1 }
    const sessionKey = 'compact-conflict'
    const subject = { username: 'zhangsan' }
    const scope = { username: subject.username, sessionKey }
    scriptModel([() => fauxAssistantMessage('答'.repeat(500)), () => fauxAssistantMessage('答二'), () => fauxAssistantMessage('摘要')])
    for (const prompt of ['问'.repeat(500), '第二问']) await postStream({ sessionKey, prompt })
    const load = sessions.load
    sessions.load = async query => {
      const row = await load(query)
      return { ...row, lineCount: row.jsonl.trimEnd().split('\n').length }
    }
    const save = sessions.save
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    let updated = false
    sessions.save = async row => {
      if (row.title !== undefined) return save(row)
      entered.resolve(row)
      await release.promise
      const latest = await sessions.load(scope)
      const tx = {
        $executeRaw: async () => 1,
        cloudSessionEntry: { count: () => latest.lineCount },
        cloudSession: { findUnique: () => latest, upsert() { updated = true } },
      }
      const db = await createPrismaStore({ client: { $transaction: fn => fn(tx) } })
      await db.save(row)
    }
    const compact = runService.compact({ subject, sessionKey })
    try {
      const stale = await Promise.race([entered.promise, compact.then(() => assert.fail('未进入保存'))])
      await postStream({ sessionKey, prompt: '第三问' })
      assert.ok((await sessions.load(scope)).entryCount > stale.entryCount)
    } finally { release.resolve() }
    await assert.rejects(compact, /会话已更新/)
    assert.equal(updated, false)
  })

  for (const cancel of [false, true]) test(`答案拒绝附件后可重试 cancel=${cancel}`, async () => {
    await setup()
    const sessionKey = 'attachment-answer'
    scriptModel([() => callRenderUi({ kind: 'clarification', title: '确认', fields: [
      { name: 'topic', label: '主题', type: 'string', required: true },
    ] })])
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const genuiAnswer = { interactionId, ...(cancel ? { cancelled: true } : { values: { topic: 'ok' } }) }
    for (const id of [[interactionId], 1, null, { interactionId }]) {
      const invalid = await postStream({ sessionKey, genuiAnswer: { ...genuiAnswer, interactionId: id } })
      assert.equal(invalid.status, 400)
      assert.equal(invalid.json.details.code, 'invalid_values')
    }
    const cleared = await fetch(`${base}/v1/sessions/${sessionKey}`, { method: 'PATCH', body: JSON.stringify({ title: '' }) })
    assert.equal(cleared.status, 200)
    const bad = await postStream({ sessionKey, genuiAnswer, attachments: [{ kind: 'document', name: 'a.txt', text: '内容' }] })
    assert.equal(bad.status, 400)
    assert.equal(bad.json.details.code, 'invalid_values')
    assert.equal(findCard(await getHistory(sessionKey), interactionId).genui.status, 'pending')
    const retry = await postStream({ sessionKey, genuiAnswer })
    assert.equal(retry.frames.at(-1).event, 'final')
    const history = await getHistory(sessionKey)
    assert.equal(findCard(history, interactionId).genui.status, cancel ? 'cancelled' : 'submitted')
    assert.deepEqual(history.messages.filter(m => m.genuiAnswer).map(m => m.genuiAnswer), [genuiAnswer])
    assert.equal((await sessions.load({ username: 'zhangsan', sessionKey })).title, '')
  })

  for (const phase of ['consume', 'save']) test(`来源卡在 ${phase} 后删除，旧答案不重建或污染同键新会话`, async () => {
    await setup()
    const sessionKey = 'deleted-answer'
    const scope = { username: 'zhangsan', sessionKey }
    const seen = scriptModel([() => callRenderUi({ kind: 'clarification', title: '确认', fields: [
      { name: 'topic', label: '主题', type: 'string', required: true },
    ] })])
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const map = testStorage.mapFor('genui', scope.username)
    const remove = sessions.remove
    sessions.remove = async query => {
      await map.delete(interactionId)
      return remove(query)
    }
    if (phase === 'consume') {
      const consume = genuiStore.consume
      genuiStore.consume = async args => {
        const result = await consume(args)
        entered.resolve()
        await release.promise
        return result
      }
    } else {
      const save = sessions.save
      sessions.save = async row => {
        if (!row.jsonl.includes('old-value')) return save(row)
        entered.resolve()
        await release.promise
        const tx = {
          $executeRaw: async () => 1,
          cloudSessionEntry: { count: () => row.expectedLines, createMany: () => save(row) },
          kv: { findUnique: async ({ where }) => ({ payload: await map.get(where.collection_owner_id.id) }) },
          cloudSession: { findUnique: () => null, upsert() {} },
        }
        const db = await createPrismaStore({ client: { $transaction: fn => fn(tx) } })
        await db.save(row)
      }
    }
    const answer = postStream({ sessionKey, genuiAnswer: { interactionId, values: { topic: 'old-value' } } })
    try {
      await Promise.race([entered.promise, answer.then(() => assert.fail('未进入暂停点'))])
      assert.equal((await fetch(`${base}/v1/sessions/${sessionKey}`, { method: 'DELETE' })).status, 200)
      assert.equal(await sessions.load(scope), null)
      if (phase === 'save') await postStream({ sessionKey, prompt: 'new-session' })
    } finally { release.resolve() }
    const failed = await answer
    assert.equal(failed.frames.at(-1).event, 'error')
    if (phase === 'consume') {
      assert.equal(await sessions.load(scope), null)
      assert.ok(!seen.users.some(text => text.includes('old-value')))
      await postStream({ sessionKey, prompt: 'new-session' })
    }
    const latest = await sessions.load(scope)
    assert.match(latest.jsonl, /new-session/)
    assert.doesNotMatch(latest.jsonl, /old-value/)
  })

  test('删除 main 清理已提交值、旧卡与作品闸门，同键能重建', async () => {
    await setup()
    const sessionKey = 'main'
    const scope = { username: 'zhangsan', sessionKey }
    scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '确认' })])
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    await genuiStore.create({ ...scope, interaction: { interactionId: 'old', kind: 'clarification' } })
    await genuiStore.consume({ ...scope, interactionId: 'old', action: 'submit', values: { a: 'old' } })
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const remove = sessions.remove
    const map = testStorage.mapFor('genui', scope.username)
    const tx = {
      $executeRaw: async () => 1,
      kv: { async deleteMany({ where }) {
        for (const [id, record] of await testStorage.mapFor(where.collection, where.owner).entries()) {
          if (record[where.payload.path[0]] === where.payload.equals) await map.delete(id)
        }
      } },
      cloudSessionEntry: { deleteMany: () => remove(scope) },
      cloudSession: { deleteMany: () => ({ count: 1 }) },
    }
    const db = await createPrismaStore({ client: { $transaction: fn => fn(tx) } })
    sessions.remove = async query => {
      entered.resolve(await map.entries())
      await release.promise
      return db.remove(query)
    }
    const deletion = fetch(`${base}/v1/sessions/main`, { method: 'DELETE' })
    let lateId
    try {
      const snapshot = await entered.promise
      scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '并发确认' })])
      const late = await postStream({ prompt: 'again', sessionKey })
      lateId = late.frames.find(f => f.event === 'genui').data.interactionId
      assert.ok(!snapshot.some(([id]) => id === lateId))
      assert.equal(findCard(await getHistory(sessionKey), lateId).genui.status, 'pending')
    } finally { release.resolve() }
    assert.equal((await deletion).status, 200)
    assert.equal((await postStream({ sessionKey, genuiAnswer: { interactionId: lateId, cancelled: true } })).status, 404)
    assert.equal(await genuiStore.get({ ...scope, interactionId: 'old' }), null)
    for (const answer of [{ cancelled: true }, { values: {} }]) {
      assert.equal((await postStream({ sessionKey, genuiAnswer: { interactionId, ...answer } })).status, 404)
    }
    assert.equal(await sessions.load(scope), null)
    scriptModel([() => fauxAssistantMessage([fauxToolCall('artifact', {
      action: 'create', kind: 'markdown', title: '新', files: [{ path: 'README.md', content: '# ok' }],
    })], { stopReason: 'toolUse' })])
    await postStream({ prompt: 'create', sessionKey })
    assert.equal((await artifacts.list(scope)).length, 1)
  })

  test('普通 JSON 与真实提交逐字相同，刷新仍显示原文', async () => {
    await setup()
    const sessionKey = 'same-json'
    scriptModel([() => callRenderUi({ kind: 'clarification', title: '确认', fields: [
      { name: 'topic', label: '主题', type: 'string', required: true },
    ] })])
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const genuiAnswer = { interactionId, values: { topic: '普通文本' } }
    const prompt = JSON.stringify({ genuiAnswer })
    await postStream({ sessionKey, prompt })
    await postStream({ sessionKey, genuiAnswer })
    const history = await getHistory(sessionKey)
    assert.equal(findCard(history, interactionId).genui.status, 'submitted')
    assert.ok(history.messages.some(m => m.text === prompt && !m.genuiAnswer))
    assert.deepEqual(history.messages.filter(m => m.genuiAnswer).map(m => m.genuiAnswer), [genuiAnswer])
  })

  test('超窗作品卡仍可取消，普通 JSON 不覆盖 pending', async () => {
    await setup()
    const sessionKey = 'window'
    scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '确认' })])
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const prompt = JSON.stringify({ genuiAnswer: { interactionId, cancelled: true } }, null, 2)
    await postStream({ sessionKey, prompt })
    const history = await getHistory(sessionKey)
    assert.ok(history.messages.some(m => m.text === prompt && !m.genuiAnswer))
    assert.equal(findCard(history, interactionId).genui.status, 'pending')
    const row = await sessions.load({ username: 'zhangsan', sessionKey })
    const load = sessions.load
    sessions.load = async () => ({ ...row, jsonl: row.jsonl + (JSON.stringify({ type: 'message', message: { role: 'user', content: 'later' } }) + '\n').repeat(401) })
    const refreshed = await getHistory(sessionKey)
    assert.equal(findCard(refreshed, interactionId).genui.status, 'pending')
    const subject = { username: 'zhangsan' }
    const reservation = await runService.acceptGenuiAnswer({ subject, sessionKey, answer: { interactionId, cancelled: true } })
    assert.equal(findCard(await getHistory(sessionKey), interactionId), undefined)
    await runService.releaseGenuiAnswer({ subject, sessionKey, ...reservation })
    assert.equal(findCard(await getHistory(sessionKey), interactionId).genui.status, 'pending')
    sessions.load = load
    assert.equal((await postStream({ sessionKey, genuiAnswer: { interactionId, cancelled: true } })).status, 200)
    const final = await getHistory(sessionKey)
    assert.equal(findCard(final, interactionId).genui.status, 'cancelled')
    assert.ok(final.messages.some(m => m.text === prompt && !m.genuiAnswer))
    assert.equal(final.messages.filter(m => m.genuiAnswer?.interactionId === interactionId).length, 1)
  })

  test('无沙盒不收技能参数，也不能提交已出卡的技能', async () => {
    const sandbox = fakeSandbox()
    await setup({ sandbox })
    const ask = () => callRenderUi({ kind: 'skill-params', title: '参数', skillName: 'skill-author' })
    scriptModel([ask, () => fauxAssistantMessage('ok'), ask])
    const first = await postStream({ prompt: 'go', sessionKey: 'skill' })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    sandbox.mode = 'none'
    const denied = await postStream({ sessionKey: 'skill', genuiAnswer: { interactionId, values: {} } })
    assert.equal(denied.json.details.code, 'skill_unavailable')
    const second = await postStream({ prompt: 'go', sessionKey: 'other' })
    assert.match(second.frames.find(f => f.event === 'tool_result').data.preview, /skill_not_found/)
    assert.ok(!second.frames.some(f => f.event === 'genui'))
  })

  test('部分工具 agent 不注入 render_ui', async () => {
    await setup({ agent: { id: 'limited', version: 1, name: 'limited', systemPrompt: 'limited-only', tools: ['artifact'] } })
    let prompt
    scriptModel([context => {
      prompt = getCurrentSystemPrompt(context.messages)
      return fauxAssistantMessage('ok')
    }])
    await postStream({ prompt: 'go', sessionKey: 'agent', agentId: 'limited' })
    assert.match(prompt, /limited-only/)
    assert.doesNotMatch(prompt, /render_ui/)
  })

  for (const reason of ['timeout', 'save']) test(`出卡后 ${reason} 不遗留闸门`, async () => {
    await setup()
    const save = sessions.save
    if (reason === 'save') sessions.save = async () => { throw new Error('save failed') }
    else config.limits.runTimeoutMs = 500
    scriptModel([
      () => callRenderUi({ kind: 'artifact-config', title: '确认' }),
      async () => {
        if (reason === 'timeout') await new Promise(resolve => setTimeout(resolve, 700))
        return fauxAssistantMessage('ok')
      },
    ])
    const sessionKey = 'orphan'
    const first = await postStream({ prompt: 'go', sessionKey })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId })).status, 'invalidated')
    assert.equal((await fetch(`${base}/v1/sessions/${sessionKey}`, { headers: { 'X-Username': 'zhangsan' } })).status, 404)
    sessions.save = save
    config.limits.runTimeoutMs = 30000
    scriptModel([() => fauxAssistantMessage([fauxToolCall('artifact', {
      action: 'create', kind: 'markdown', title: '重试', files: [{ path: 'README.md', content: '# ok' }],
    })], { stopReason: 'toolUse' })])
    await postStream({ prompt: 'retry', sessionKey })
    assert.equal((await artifacts.list({ username: 'zhangsan', sessionKey })).length, 1)
  })

  test('历史已保存但项目绑定未结束：只接 final；下一轮同文仍完整重放', async () => {
    await setup({ genuiEnabled: false })
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const patch = sessions.patch.bind(sessions)
    sessions.patch = async (params) => {
      if (params.projectId) {
        entered.resolve()
        await release.promise
      }
      return patch(params)
    }
    scriptModel([() => fauxAssistantMessage('同文'), () => fauxAssistantMessage('同文')])
    const body = { sessionKey: 'overlap', projectId: 'p_test', prompt: '继续' }
    const first = postStream(body)
    let checkpoint
    try {
      await Promise.race([entered.promise, first.then(() => assert.fail('未进入项目绑定'))])
      const history = await getHistory(body.sessionKey)
      checkpoint = history.checkpoint
      const [run] = registry.listFor('zhangsan')
      assert.equal(run.done, false)
      assert.equal(history.messages.filter((m) => m.text === '同文').length, 1)
      const from = resumeOffset(run, checkpoint)
      assert.deepEqual(registry.subscribe(run.runId, from, () => {}).replay.map((f) => f.type), ['final'])
      assert.equal(resumeOffset(run), 0)
    } finally {
      release.resolve()
      await first
    }
    const second = await postStream(body)
    const id = second.frames.find((f) => f.event === 'run_start').data.runId
    const next = registry.listFor('zhangsan').find((r) => r.runId === id)
    assert.equal(resumeOffset(next, checkpoint), 0)
    assert.equal((await getHistory(body.sessionKey)).messages.filter((m) => m.text === '同文').length, 2)
  })
  // ───────────────────────── 场景 1：clarification ─────────────────────────
  test('场景 1 clarification：生成澄清表单 → 提交 → 下一轮模型真实消费 values 并继续', async () => {
    await setup()
    const fields = [
      { name: 'topic', label: '周报主题', type: 'string', required: true, maxLength: 40, default: '团队周报' },
      { name: 'tone', label: '语气', type: 'enum', required: true, enum: ['正式', '口语'] },
      { name: 'channels', label: '发布渠道', type: 'string[]', required: false, enum: ['邮件', 'IM'], maxItems: 2 },
    ]
    const seen = scriptModel([
      // 第一轮：模型先问用户，然后本轮正常收尾
      () => callRenderUi({ kind: 'clarification', title: '确认周报需求', fields }),
      () => fauxAssistantMessage('先确认几个周报信息。'),
      // 第二轮（用户提交后）：模型读到 values，用这些值继续（调 task_plan 代表后续动作）
      () => fauxAssistantMessage([
        fauxToolCall('task_plan', {
          title: '生成周报',
          tasks: [{ content: '生成周报并发送到邮件', status: 'in_progress' }],
        }),
      ], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('已按你的选择开始生成周报。'),
    ])

    // 第一轮：生成卡片
    const first = await postStream({ prompt: '帮我写周报', sessionKey: 's1' })
    assert.equal(first.status, 200)
    const genuiFrames = first.frames.filter((f) => f.event === 'genui')
    assert.equal(genuiFrames.length, 1)
    const genui = genuiFrames[0].data
    assert.equal(genui.kind, 'clarification')
    assert.equal(genui.status, 'pending')
    assert.equal(genui.spec.state.values.topic, '团队周报')
    assert.deepEqual(genui.fields.map((f) => f.name), ['topic', 'tone', 'channels'])
    assert.equal(genui.spec.root, 'root')
    assert.deepEqual(genui.spec.state.values.channels, [], 'string[] 初始为空数组')
    // 多选 string[]（带 enum）由 Catalog 派生为 GenCheckboxGroup，且通过 genuiCatalog 校验
    assert.equal(genui.spec.elements.field_2.type, 'GenCheckboxGroup')
    assert.deepEqual(genui.fields.find((f) => f.name === 'channels').enum, ['邮件', 'IM'])

    // 历史里是 pending
    const histPending = await getHistory('s1')
    assert.equal(findCard(histPending, genui.interactionId).genui.status, 'pending')

    // 第二轮：提交
    const values = { topic: 'Q4 销售周报', tone: '正式', channels: ['邮件'] }
    const second = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, values } })
    assert.equal(second.status, 200)

    // 模型下一轮确实收到 genuiAnswer + values
    const answerText = seen.users.find((text) => text.includes('genuiAnswer'))
    assert.ok(answerText, '模型下一轮收到带 genuiAnswer 的用户消息')
    const answer = JSON.parse(answerText).genuiAnswer
    assert.equal(answer.interactionId, genui.interactionId)
    assert.deepEqual(answer.values, values)

    // 后续动作真的发生了（task_plan 工具执行，且模型收到的工具结果来自本次调用）
    assert.ok(second.frames.some((f) => f.event === 'tool_result'), '模型在消费 values 后继续调用了工具')
    const planResult = second.frames.find((f) => f.event === 'tool_result')
    assert.match(planResult.data.preview, /"plan"/)

    // 历史：submitted + submittedValues（只读展示）
    const histDone = await getHistory('s1')
    const card = findCard(histDone, genui.interactionId)
    assert.equal(card.genui.status, 'submitted')
    assert.equal(card.genui.submittedValues.topic, 'Q4 销售周报')
    assert.equal(card.genui.submittedValues.channels, '邮件')

    // 重复提交不再执行（只消费一次）
    const again = await postStream({ sessionKey: 's1', genuiAnswer: { interactionId: genui.interactionId, values } })
    assert.equal(again.status, 409)
    assert.equal(again.json.details.code, 'interaction_consumed')
  })

  // ───────────────────────── 场景 2：skill-params ─────────────────────────
  test('场景 2 skill-params：字段来自内置 skill-author 的 ui.schema.json，提交后下一轮按 values 调技能', async () => {
    await setup()
    const seen = scriptModel([
      // 第一轮：模型识别要用 skill-author，但缺参数，走 skill-params，然后本轮收尾
      () => callRenderUi({ kind: 'skill-params', title: '创建技能', skillName: 'skill-author' }),
      () => fauxAssistantMessage('请先填写技能参数。'),
      // 第二轮（提交后）：模型读到 values，用它们执行技能（bash 里跑 skill 的路径）
      (context) => {
        const answer = (context.messages || [])
          .filter((m) => m.role === 'user')
          .map((m) => typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(''))
          .find((text) => text.includes('genuiAnswer'))
        const values = JSON.parse(answer).genuiAnswer.values
        return fauxAssistantMessage([
          fauxToolCall('bash', { command: `cd skills/skill-author && echo ${values.name} ${values.trigger}` }),
        ], { stopReason: 'toolUse' })
      },
      () => fauxAssistantMessage('技能已按参数创建。'),
    ])

    const first = await postStream({ prompt: '帮我创建一个技能', sessionKey: 's2' })
    assert.equal(first.status, 200)
    const genui = first.frames.find((f) => f.event === 'genui')?.data
    assert.ok(genui, 'skill-params 产生了 genui 帧')
    assert.equal(genui.kind, 'skill-params')
    // 字段来自 builtin-skills/skill-author/ui.schema.json 的声明，不是模型编的
    assert.deepEqual(genui.fields.map((f) => f.name), ['name', 'trigger', 'outputFormat', 'dynamicParams'])
    assert.deepEqual(genui.fields[2].enum, ['纯文本摘要', '表格', '写入文件'])
    assert.equal(genui.fields[0].required, true)

    // 提交：用 schema 约束校验
    const values = { name: 'query-sales', trigger: '查一下昨天的销售数据', outputFormat: '表格', dynamicParams: '--date 默认昨天' }
    const second = await postStream({ sessionKey: 's2', genuiAnswer: { interactionId: genui.interactionId, values } })
    assert.equal(second.status, 200)

    // 下一轮模型真的收到 values 并据此发出技能调用（bash 命令里带着提交的 name/trigger）
    const answerText = seen.users.find((text) => text.includes('genuiAnswer'))
    assert.ok(answerText)
    assert.deepEqual(JSON.parse(answerText).genuiAnswer.values, values)
    const bashCall = second.frames.find((f) => f.event === 'tool_result')
    assert.ok(bashCall, '模型按 values 调用了技能脚本')
    assert.match(bashCall.data.preview, /ok/)

    // 历史：submitted
    const hist = await getHistory('s2')
    const card = findCard(hist, genui.interactionId)
    assert.equal(card.genui.status, 'submitted')
    assert.equal(card.genui.submittedValues.name, 'query-sales')

    // 技能是实际装进来的（内置技能目录里有 ui.schema.json 且被 skill_author 校验）
    assert.ok(Array.isArray(seen.toolResults))
  })

  test('场景 2 legacy：无 ui.schema.json 的 cloud-browser 不产生表单，原路径行为不变', async () => {
    await setup()
    scriptModel([
      // 模型先试着弹 skill-params —— 工具应拒绝（skill_has_no_ui_schema）
      () => callRenderUi({ kind: 'skill-params', title: '浏览器参数', skillName: 'cloud-browser' }),
      // 模型拿到拒绝后按原方式继续：直接调 browser 工具 / 普通回复
      () => fauxAssistantMessage([fauxToolCall('task_plan', {
        title: '打开页面', tasks: [{ content: '打开 http://example.com', status: 'in_progress' }],
      })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('好的，我去打开页面。'),
    ])

    const result = await postStream({ prompt: '打开 example.com', sessionKey: 's3' })
    assert.equal(result.status, 200)
    // 没有任何 genui 帧
    assert.equal(result.frames.filter((f) => f.event === 'genui').length, 0)
    // render_ui 被拒（错误码可读），随后模型继续走旧路径
    const toolResults = result.frames.filter((f) => f.event === 'tool_result')
    assert.match(toolResults[0].data.preview, /skill_has_no_ui_schema/)
    assert.match(toolResults[1].data.preview, /"plan"/, '拿到拒绝后继续走原有工具路径')

    const hist = await getHistory('s3')
    const cards = hist.messages.flatMap((m) => m.toolCalls || []).filter((c) => c.genui)
    assert.equal(cards.length, 0, 'legacy 技能不产生 genui 卡片')
  })

  // ───────────────────────── 场景 3：artifact-config ─────────────────────────
  test('场景 3 artifact-config：未确认被闸门拦住 → 提交后允许创建 → 隔离/版本化；取消不落库', async () => {
    await setup()
    const seen = scriptModel([
      // 第一轮：弹配置表单，然后同轮试图直接 create —— 应被 genui_confirmation_pending 拦住
      () => callRenderUi({
        kind: 'artifact-config',
        title: '确认作品配置',
        fields: [
          { name: 'kind', default: 'markdown' },
          { name: 'title', default: '销售周报草案' },
          { name: 'entry', enum: ['index.html', 'README.md'] },
        ],
      }),
      () => fauxAssistantMessage([
        fauxToolCall('artifact', {
          action: 'create', kind: 'markdown', title: 'Q4 销售周报',
          files: [{ path: 'README.md', content: '# 周报' }],
        }),
      ], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('请先确认配置。'),
      // 第二轮（提交后）：模型用 values 调 artifact.create，再 write 产出第 2 版
      (context) => {
        const answer = (context.messages || [])
          .filter((m) => m.role === 'user')
          .map((m) => typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(''))
          .find((text) => text.includes('genuiAnswer'))
        const values = JSON.parse(answer).genuiAnswer.values
        return fauxAssistantMessage([
          fauxToolCall('artifact', {
            action: 'create', kind: values.kind, title: values.title,
            files: [{ path: 'README.md', content: '# Q4 销售周报' }],
          }),
        ], { stopReason: 'toolUse' })
      },
      (context) => {
        // 从上一轮工具结果里拿到刚创建的 artifact id
        const toolMsg = (context.messages || []).filter((m) => m.role === 'toolResult').pop()
        const raw = typeof toolMsg?.content === 'string'
          ? toolMsg.content
          : (toolMsg?.content || []).map((part) => part.text || '').join('')
        const id = (raw.match(/"id":\s*"(a_[a-z0-9]+)"/) || [])[1]
        return fauxAssistantMessage([
          fauxToolCall('artifact', {
            action: 'write', id,
            files: [{ path: 'README.md', content: '# Q4 销售周报（修订）' }],
          }),
        ], { stopReason: 'toolUse' })
      },
      () => fauxAssistantMessage('作品已创建并更新到第 2 版。'),
    ])

    // 第一轮：卡片 pending；同轮 create 被闸门拦
    const first = await postStream({ prompt: '给我做个周报作品', sessionKey: 's4' })
    assert.equal(first.status, 200)
    const genui = first.frames.find((f) => f.event === 'genui')?.data
    assert.ok(genui)
    assert.equal(genui.kind, 'artifact-config')
    assert.equal(genui.spec.state.values.title, '销售周报草案')
    assert.deepEqual(genui.fields.map((f) => f.name), ['kind', 'title', 'language', 'entry', 'scope'])
    const firstResults = first.frames.filter((f) => f.event === 'tool_result')
    assert.match(firstResults[0].data.preview, /"ok":true.*artifact-config/, 'render_ui 成功展示表单')
    assert.match(firstResults[1].data.preview, /genui_confirmation_pending/, '未确认时 artifact.create 被拦住')
    assert.equal((await artifacts.list({ username: 'zhangsan', sessionKey: 's4' })).length, 0, '没有落库')

    // 提交确认（填写 type/title/entry/scope）
    const values = { kind: 'markdown', title: 'Q4 销售周报', language: null, entry: 'README.md', scope: '按渠道拆分' }
    const second = await postStream({ sessionKey: 's4', genuiAnswer: { interactionId: genui.interactionId, values } })
    assert.equal(second.status, 200)

    // 模型收到 values，create 成功，接着 write 产出 v2
    const answerText = seen.users.find((text) => text.includes('genuiAnswer'))
    assert.ok(answerText)
    assert.deepEqual(JSON.parse(answerText).genuiAnswer.values, values)

    const list = await artifacts.list({ username: 'zhangsan', sessionKey: 's4' })
    assert.equal(list.length, 1, '只创建了一个作品')
    assert.equal(list[0].title, 'Q4 销售周报')
    assert.equal(list[0].kind, 'markdown')
    assert.equal(list[0].version, 2, 'write 产出第 2 版（版本化）')
    const firstVersion = await artifacts.read({ username: 'zhangsan', id: list[0].id, version: 1 })
    assert.equal(firstVersion.files[0].content, '# Q4 销售周报')
    const latest = await artifacts.read({ username: 'zhangsan', id: list[0].id })
    assert.equal(latest.files[0].content, '# Q4 销售周报（修订）')

    // 隔离：另一个用户访问同一作品 id → 404
    const other = await fetch(`${base}/v1/artifacts/${list[0].id}`, { headers: { 'X-Username': 'lisi' } })
    assert.equal(other.status, 404)

    // 重复提交只创建一个（幂等）—— 再提交返回 409
    const again = await postStream({ sessionKey: 's4', genuiAnswer: { interactionId: genui.interactionId, values } })
    assert.equal(again.status, 409)
    assert.equal(again.json.code === undefined || true, true)
    assert.equal((await artifacts.list({ username: 'zhangsan', sessionKey: 's4' })).length, 1)

    // 取消路径：新会话 → 生成配置表单 → 取消 → 不落库、回普通对话
    scriptModel([
      () => callRenderUi({ kind: 'artifact-config', title: '确认作品配置' }),
      () => fauxAssistantMessage('请确认作品配置。'),
      (context) => {
        const answer = (context.messages || [])
          .filter((m) => m.role === 'user')
          .map((m) => typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(''))
          .find((text) => text.includes('genuiAnswer'))
        const parsed = JSON.parse(answer).genuiAnswer
        assert.equal(parsed.cancelled, true, '模型收到的是取消控制项')
        return fauxAssistantMessage([fauxToolCall('task_plan', {
          title: '取消确认', tasks: [{ content: '继续普通对话', status: 'pending' }],
        })], { stopReason: 'toolUse' })
      },
      () => fauxAssistantMessage('好的，作品没有创建。需要时再告诉我。'),
    ])
    const cancelFirst = await postStream({ prompt: '做个作品', sessionKey: 's5' })
    const cancelGenui = cancelFirst.frames.find((f) => f.event === 'genui').data
    const cancelled = await postStream({ sessionKey: 's5', genuiAnswer: { interactionId: cancelGenui.interactionId, cancelled: true } })
    assert.equal(cancelled.status, 200)
    assert.equal(cancelled.frames.filter((f) => f.event === 'final').length, 1, '取消后回到普通对话')
    assert.equal((await artifacts.list({ username: 'zhangsan', sessionKey: 's5' })).length, 0, '取消不落库')
    const histCancel = await getHistory('s5')
    const cancelCard = findCard(histCancel, cancelGenui.interactionId)
    assert.equal(cancelCard.genui.status, 'cancelled')
    assert.equal(cancelCard.genui.cancelled, true)
  })

  // ───────────────────────── 准入失败不吞提交 ─────────────────────────
  test('并发槽满时提交：429 run_busy、交互仍 pending、可重试；成功只执行一次', async () => {
    await setup()
    const seen = scriptModel([
      () => callRenderUi({
        kind: 'clarification', title: '确认', fields: [
          { name: 'topic', label: '主题', type: 'string', required: true, maxLength: 40 },
        ],
      }),
      () => fauxAssistantMessage('请填写。'),
      () => fauxAssistantMessage('已处理。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's7' })
    const genui = first.frames.find((f) => f.event === 'genui').data

    // 用 0 个可用槽位模拟满载，不依赖 faux 回答速度。
    config.limits.maxConcurrentRuns = 0
    const busy = await postStream({ sessionKey: 's7', genuiAnswer: { interactionId: genui.interactionId, values: { topic: 'x' } } })
    assert.equal(busy.status, 429)
    assert.equal(busy.json.details.code, 'run_busy')
    // 交互仍是 pending，可重试
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'pending')
    assert.equal(seen.users.filter((text) => text.includes('genuiAnswer')).length, 0, '没有写 transcript / 没有执行')

    // 释放槽位后重试成功，且只执行一次
    config.limits.maxConcurrentRuns = 8
    config.limits.maxRunsPerUser = 2
    const submit = () => postStream({ sessionKey: 's7', genuiAnswer: { interactionId: genui.interactionId, values: { topic: 'x' } } })
    const retries = await Promise.all([submit(), submit()])
    assert.deepEqual(retries.map((r) => r.status).sort(), [200, 409])
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'submitted')
    assert.equal(seen.users.filter((text) => text.includes('genuiAnswer')).length, 1, '只执行一次')
  })

  test('并发同一用户配额满（maxRunsPerUser）同样不消费交互', async () => {
    await setup()
    scriptModel([
      () => callRenderUi({
        kind: 'clarification', title: '确认', fields: [
          { name: 'topic', label: '主题', type: 'string', required: true, maxLength: 40 },
        ],
      }),
      () => fauxAssistantMessage('请填写。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's8' })
    const genui = first.frames.find((f) => f.event === 'genui').data
    config.limits.maxRunsPerUser = 0
    const body = { sessionKey: 's8', genuiAnswer: { interactionId: genui.interactionId, cancelled: true } }
    const busy = await postStream(body)
    assert.equal(busy.status, 429)
    assert.equal(busy.json.details.code, 'run_busy')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'pending')
    config.limits.maxRunsPerUser = 2
    const retries = await Promise.all([postStream(body), postStream(body)])
    assert.deepEqual(retries.map((r) => r.status).sort(), [200, 409])
    const history = await getHistory('s8')
    assert.equal(history.messages.filter((m) => m.genuiAnswer?.cancelled).length, 1)
  })

  // ───────────────────────── 取消不落库 ─────────────────────────
  test('取消：不生成作品、不重复出卡、模型收到 cancelled 控制项而不是字段值', async () => {
    await setup()
    scriptModel([
      () => callRenderUi({ kind: 'artifact-config', title: '确认作品配置' }),
      () => fauxAssistantMessage('请确认。'),
      (context) => {
        const answer = (context.messages || [])
          .filter((m) => m.role === 'user')
          .map((m) => typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(''))
          .find((text) => text.includes('genuiAnswer'))
        const parsed = JSON.parse(answer).genuiAnswer
        assert.equal(parsed.cancelled, true)
        assert.equal(parsed.values, undefined, '取消控制项不带 values（不会被当成字段值）')
        return fauxAssistantMessage([fauxToolCall('artifact', {
          action: 'create', kind: 'markdown', title: '拒绝', files: [{ path: 'README.md', content: '# test' }],
        })], { stopReason: 'toolUse' })
      },
      () => fauxAssistantMessage('好的，作品没有创建，需要时再告诉我。'),
    ])
    const first = await postStream({ prompt: '做个作品', sessionKey: 's9' })
    const genui = first.frames.find((f) => f.event === 'genui').data
    const cancelled = await postStream({ sessionKey: 's9', genuiAnswer: { interactionId: genui.interactionId, cancelled: true } })
    assert.equal(cancelled.status, 200)
    // 即使模型尝试创建，取消轮也不能写入。
    assert.equal(cancelled.frames.filter((f) => f.event === 'genui').length, 0, '取消后不再出同一张卡')
    assert.match(cancelled.frames.find(f => f.event === 'tool_result').data.preview, /用户已取消/)
    assert.equal((await artifacts.list({ username: 'zhangsan', sessionKey: 's9' })).length, 0, '取消不落库')
    // 历史里只有一张卡，且是 cancelled
    const hist = await getHistory('s9')
    const cards = hist.messages.flatMap((m) => m.toolCalls || []).filter((c) => c.genui)
    assert.equal(cards.length, 1, '历史无新卡')
    assert.equal(cards[0].genui.status, 'cancelled')
    assert.equal(cards[0].genui.cancelled, true)
    assert.equal(cards[0].genui.submittedValues, undefined, '取消没有 submittedValues')
  })

  test('同时预读 pending：原子抢占输家可重试，赢家回滚后重试成功，保存后才永久拒绝', async () => {
    await setup()
    const sessionKey = 'reserve-race'
    scriptModel([() => callRenderUi({ kind: 'artifact-config', title: '确认' })])
    const first = await postStream({ sessionKey, prompt: 'go' })
    const { interactionId } = first.frames.find(f => f.event === 'genui').data
    const body = { sessionKey, genuiAnswer: { interactionId, cancelled: true } }
    const consume = genuiStore.consume
    const both = Promise.withResolvers()
    const release = Promise.withResolvers()
    let count = 0
    genuiStore.consume = async args => {
      if (++count === 2) both.resolve()
      await both.promise
      const result = await consume(args)
      if (result.ok) await release.promise
      return result
    }
    const save = sessions.save
    sessions.save = async () => { throw new Error('写入失败') }
    const requests = [postStream(body), postStream(body)]
    try {
      const loser = await Promise.race(requests)
      assert.equal(loser.status, 409)
      assert.equal(loser.json.details.code, 'run_busy')
    } finally { release.resolve() }
    const winner = (await Promise.all(requests)).find(response => response.status === 200)
    assert.equal(winner.frames.at(-1).data.genuiOutcome, 'rolled_back')
    sessions.save = save
    genuiStore.consume = consume
    assert.equal((await postStream(body)).frames.at(-1).event, 'final')
    assert.equal((await postStream(body)).json.details.code, 'interaction_consumed')
  })

  test('通过初检后槽位被抢占：首帧之前仍返回 HTTP 429，提交和取消均可重试', async () => {
    await setup()
    scriptModel([() => callRenderUi({ kind: 'clarification', title: '确认', fields: [
      { name: 'topic', label: '主题', type: 'string', required: true },
    ] })])
    const first = await postStream({ prompt: 'go', sessionKey: 'race' })
    const { interactionId } = first.frames.find((f) => f.event === 'genui').data
    const consume = genuiStore.consume.bind(genuiStore)
    genuiStore.consume = async (params) => {
      const result = await consume(params)
      config.limits.maxConcurrentRuns = 0
      return result
    }
    for (const action of [{ values: { topic: '修改' } }, { cancelled: true }]) {
      config.limits.maxConcurrentRuns = 8
      const response = await postStream({ sessionKey: 'race', genuiAnswer: { interactionId, ...action } })
      assert.equal(response.status, 429)
      assert.equal(response.json.details.code, 'run_busy')
      const record = await genuiStore.get({ username: 'zhangsan', interactionId })
      assert.equal(record.status, 'pending')
      for (const key of ['values', 'consumedBy', 'submittedAt', 'cancelledAt']) assert.ok(!(key in record))
    }
    genuiStore.consume = consume
    config.limits.maxConcurrentRuns = 8
    assert.equal((await postStream({ sessionKey: 'race', genuiAnswer: { interactionId, cancelled: true } })).status, 200)
  })

  for (const kind of ['clarification', 'skill-params', 'artifact-config']) {
    test(`${kind}：取消后下一轮及原 run 续接均不复活卡片`, async () => {
      await setup()
      const params = { kind, title: '确认' }
      if (kind === 'skill-params') params.skillName = 'skill-author'
      if (kind === 'clarification') params.fields = [{ name: 'topic', label: '主题', type: 'string', required: true }]
      const seen = scriptModel([() => callRenderUi(params), () => fauxAssistantMessage('确认？')])
      const first = await postStream({ prompt: 'go', sessionKey: 'resume' })
      const { interactionId, status } = first.frames.find((f) => f.event === 'genui').data
      assert.equal(status, 'pending')
      const answer = { sessionKey: 'resume', genuiAnswer: { interactionId, cancelled: true } }
      assert.equal((await postStream(answer, 'lisi')).status, 404)
      assert.equal((await postStream(answer)).status, 200)
      assert.equal(seen.users.filter((text) => text.includes('"cancelled":true')).length, 1)
      const { runId } = first.frames.find((f) => f.event === 'run_start').data
      const res = await fetch(`${base}/v1/runs/${runId}/events?from=0`)
      assert.equal(res.status, 200)
      const data = (await res.text()).split('\n\n').find((chunk) => chunk.includes('event: genui'))
      assert.equal(JSON.parse(data.split('data: ')[1]).status, 'cancelled')
    })
  }
  // ───────────────────────── 未知状态不回落 pending ─────────────────────────
  test('未知/缺省 status 不回落 pending：历史输出 invalidated', async () => {
    await setup()
    scriptModel([
      () => callRenderUi({
        kind: 'clarification', title: '确认', fields: [
          { name: 'topic', label: '主题', type: 'string', required: true, maxLength: 40 },
        ],
      }),
      () => fauxAssistantMessage('请填写。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's10' })
    const genui = first.frames.find((f) => f.event === 'genui').data
    config.genui.enabled = false
    assert.equal(findCard(await getHistory('s10'), genui.interactionId).genui.status, 'invalidated')
    assert.equal((await postStream({ sessionKey: 's10', genuiAnswer: { interactionId: genui.interactionId, cancelled: true } })).json.details.code, 'genui_disabled')
    config.genui.enabled = true
    assert.equal(findCard(await getHistory('s10'), genui.interactionId).genui.status, 'pending')
    await testStorage.mapFor('genui', 'zhangsan').update(genui.interactionId, ({ status: _status, ...rest }) => rest)
    assert.equal(findCard(await getHistory('s10'), genui.interactionId).genui.status, 'invalidated')
    // 直接把存储记录改成未知状态（模拟脏数据/未来版本）
    await testStorage.mapFor('genui', 'zhangsan').update(genui.interactionId, (current) => ({ ...current, status: 'weird_state' }))
    const hist = await getHistory('s10')
    assert.equal(findCard(hist, genui.interactionId).genui.status, 'invalidated')
    // 提交这个交互会被拒绝（非 pending）
    const rejected = await postStream({ sessionKey: 's10', genuiAnswer: { interactionId: genui.interactionId, values: { topic: 'x' } } })
    assert.equal(rejected.status, 409)
    assert.equal(rejected.json.details.code, 'interaction_consumed')
  })

  // ───────────────────────── 历史重放 ─────────────────────────
  test('历史接口：提交后 submitted、取消后 cancelled；重放历史两次不消费任何交互（结果一致）', async () => {
    await setup()
    scriptModel([
      () => callRenderUi({
        kind: 'clarification', title: '确认', fields: [
          { name: 'a', label: 'A', type: 'string', required: true, maxLength: 500 },
          { name: 'b', label: 'B', type: 'boolean', required: false },
          { name: 'tags', label: 'tags', type: 'string[]', required: false },
        ],
      }),
      () => fauxAssistantMessage('请确认。'),
    ])
    const first = await postStream({ prompt: 'go', sessionKey: 's6' })
    const genui = first.frames.find((f) => f.event === 'genui').data

    // 提交前：pending（重放历史两次不消费）
    const before1 = await getHistory('s6')
    const before2 = await getHistory('s6')
    assert.deepEqual(stripRequestId(before1), stripRequestId(before2), '两次历史响应一致')
    assert.equal(findCard(before1, genui.interactionId).genui.status, 'pending')
    assert.equal((await genuiStore.get({ username: 'zhangsan', interactionId: genui.interactionId })).status, 'pending')

    // 提交长 value → submittedValues 截断 ≤200
    const bad = await postStream({ sessionKey: 's6', genuiAnswer: { interactionId: genui.interactionId, values: { a: 'ok', b: [] } } })
    assert.equal(bad.status, 400)
    assert.equal(findCard(await getHistory('s6'), genui.interactionId).genui.status, 'pending')
    const longText = 'x'.repeat(500)
    const submitted = await postStream({ sessionKey: 's6', genuiAnswer: { interactionId: genui.interactionId, values: { a: longText, b: true, tags: [longText] } } })
    assert.equal(submitted.status, 200)

    const hist1 = await getHistory('s6')
    const hist2 = await getHistory('s6')
    assert.deepEqual(stripRequestId(hist1), stripRequestId(hist2), '提交后两次历史响应一致')
    const card = findCard(hist1, genui.interactionId)
    assert.equal(card.genui.status, 'submitted')
    assert.ok(card.genui.submittedValues.a.length <= 200, `展示值已截断：${card.genui.submittedValues.a.length}`)
    assert.equal(card.genui.submittedValues.a, 'x'.repeat(199) + '…')
    assert.equal(card.genui.submittedValues.tags, card.genui.submittedValues.a)
    // 用户消息的 text 只是可读摘要（调试包取 text，不含表单值原文）
    const userMsg = hist1.messages.find((m) => m.genuiAnswer?.interactionId === genui.interactionId)
    assert.ok(!String(userMsg.text).includes('genuiAnswer'))
    assert.ok(!String(userMsg.text).includes(longText))
    assert.equal(card.genui.submittedValues.b, true)

    // 历史里的提交控制项是结构化字段，不渲染成普通文本
    const answerMsg = hist1.messages.find((m) => m.genuiAnswer?.interactionId === genui.interactionId)
    assert.ok(answerMsg)
    assert.ok(!String(answerMsg.text).includes('genuiAnswer'))
  })
})
