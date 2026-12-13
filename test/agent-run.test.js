/**
 * agent profile **真的接进了这一轮**吗。
 *
 * 与 context-prompt.test.js 同一个理由：单测 `agentSystemPrompt()` 只能证明函数会拼
 * 字符串。整条链上任何一处断了（run-service 没组装、resolveForRun 没取到、
 * 白名单没套上、会话没落库），表现都是同一件事 —— **界面上配了一个 agent，
 * 模型却还是那个通用 agent**，而且没有任何报错。
 *
 * 所以这里跑真的一轮，断言三件只有整条链都通才会成立的事：
 *   1. 模型收到的系统提示里有这个 agent 的角色说明
 *   2. 新会话把 agentId / agentVersion 落了库（否则下一轮就退回通用）
 *   3. 技能白名单真的把它没勾的技能挡在外面
 */
import { test, describe, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { getCurrentSystemPrompt, registerFauxProvider, fauxAssistantMessage } from '@earendil-works/pi-ai/compat'

import { createRunService } from '../src/agent/run-service.js'
import { createAgentStore } from '../src/agents/store.js'
import { TITLE_PROMPT } from '../src/sessions/title.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'
import { buildModel } from '../src/models/model-factory.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const testStorage = createMemoryStorage()
beforeEach(() => testStorage.reset())

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent } }

let faux
let model
before(() => {
  faux = registerFauxProvider({
    api: 'openai-completions',
    provider: 'ap-gateway',
    models: [{ id: 'test-model', name: 'test', contextWindow: 100000, maxTokens: 2048 }],
    tokensPerSecond: 100000,
  })
  model = buildModel({ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' })
  model.provider = faux.getModel().provider
  model.api = faux.getModel().api
})
after(() => faux?.unregister())

/** 跑一轮，回收模型真正收到的系统提示。responder 每次用完自己续上（理由见 context-prompt.test.js） */
function captureSystemPrompt(reply = '好的') {
  const captured = { systemPrompt: '', messages: [] }
  const responder = (context) => {
    faux.appendResponses([responder])
    if (getCurrentSystemPrompt(context.messages) === TITLE_PROMPT) return fauxAssistantMessage('测试标题')
    captured.systemPrompt = getCurrentSystemPrompt(context.messages) || captured.systemPrompt
    captured.messages = context.messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(({ role, content }) => [role, typeof content === 'string' ? content
        : content.filter(c => c.type === 'text').map(c => c.text).join('')])
    return fauxAssistantMessage(reply)
  }
  faux.setResponses([responder])
  return captured
}

/**
 * 假沙盒（与 skills.test.js 同一份）。
 *
 * 有了它 run-turn 才会注册 bash / read / write / edit —— 而 pi 只在**有 read 工具**时
 * 才把技能段拼进系统提示（见 pi 的 system-prompt.js）。sandbox: 'none' 的话
 * 技能这一段根本不会出现，那条断言就成了空过。
 */
function fakeSandbox() {
  const files = new Map()
  return {
    mode: 'http',
    files,
    async exec() { return { exitCode: 0, stdout: '', stderr: '' } },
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
    async statFile({ path: p }) {
      if (!files.has(p)) throw new Error(`沙盒里没有 ${p}`)
      return { path: p, kind: 'file', size: files.get(p).length }
    },
    async browserAction() { return { ok: true } },
    async release() {},
  }
}

/** 造两个技能。技能目录的形状是 `dir/<name>/SKILL.md` */
async function makeSkills(root) {
  const dir = path.join(root, 'skills')
  for (const name of ['data-query', 'weekly-report']) {
    await mkdir(path.join(dir, name), { recursive: true })
    await writeFile(
      path.join(dir, name, 'SKILL.md'),
      `---\nname: ${name}\ndescription: ${name} 的说明\n---\n\n# ${name}\n`,
    )
  }
  return dir
}

describe('agent profile 接进这一轮', () => {
  let root
  let sessions
  let agents
  let runService
  let catalogReads
  let diagnosticStarts

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ap-agent-run-'))
    const skillDir = await makeSkills(root)
    const config = {
      dataDir: root,
      memory: { enabled: false, capture: false },
      projects: { enabled: false },
      agents: { enabled: true },
      cron: { enabled: false },
      limits: { maxConcurrentRuns: 8, maxRunsPerUser: 2, runTimeoutMs: 30000 },
      skills: { dirs: [skillDir], libsDir: '' },
      sandbox: { mode: 'none' },
      bridge: { browserCookieDomains: [] },
      llm: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, extraPatterns: [] } },
    }
    sessions = createMemorySessionStore()
    agents = createAgentStore({ storage: testStorage, config, logger: silent })
    catalogReads = []
    diagnosticStarts = []
    runService = createRunService({
      diagnostics: { start(row) { diagnosticStarts.push(row) }, event() {}, finish() {} },
      mcp: { async loadForRun(selection) { catalogReads.push(selection); return {} } },
      config,
      logger: silent,
      store: sessions,
      sandbox: fakeSandbox(),
      broker: {
        getLlmAccess: async () => ({ models: [{ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' }], apiKey: 'k' }),
        issueRunTicket: () => ({ ticket: 't', expiresAt: Date.now() + 60000 }),
        revokeRunTicket() {},
      },
      metrics: { recordRun() {} },
      agents,
    })
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  const run = (overrides = {}) => runService.execute({
    subject: { username: 'zhangsan', credential: '' },
    sessionKey: 'main',
    prompt: '你好',
    ...overrides,
  })

  test('market runs bind only the caller and reject replaced or withdrawn sessions before model access', async () => {
    const draft = await agents.create({ username: 'author', name: 'Public', systemPrompt: 'Published role', mcpServerIds: ['docs'] })
    const args = { username: 'author', agentId: draft.id, version: 1 }
    const { id } = await agents.publish(args)
    const captured = captureSystemPrompt()
    await run({ agentId: id })
    assert.match(captured.systemPrompt, /Published role/)
    assert.deepEqual(diagnosticStarts.map(row => [row.username, row.chatAgentId]), [['zhangsan', id]])
    assert.deepEqual(catalogReads, [{ username: 'zhangsan', ids: ['docs'] }])
    const saved = await sessions.load({ username: 'zhangsan', sessionKey: 'main' })
    assert.equal(saved.agentId, id)
    assert.equal(saved.agentVersion, 1)
    await agents.update({ ...args, expectedVersion: 1, systemPrompt: 'Replacement' })
    await agents.publish({ ...args, version: 2 })
    await assert.rejects(run(), { status: 409 })
    await agents.unpublish(args)
    await assert.rejects(run({ agentId: draft.id }), { status: 404 })
    await assert.rejects(run({ agentId: id, sessionKey: 'fresh' }), { status: 404 })
    assert.deepEqual(await sessions.load({ username: 'zhangsan', sessionKey: 'main' }), saved)
    assert.equal(catalogReads.length, 1)
  })

  test('only the pinned agent snapshot selects MCP connections', async () => {
    const username = 'zhangsan'
    await run({ sessionKey: 'generic', mcpServerIds: ['ignored'] })
    const unbound = await agents.create({ username, name: 'unbound' })
    await run({ sessionKey: 'unbound', agentId: unbound.id })
    assert.deepEqual(catalogReads, [])
    const agent = await agents.create({ username, name: 'bound', mcpServerIds: ['docs'] })
    await run({ agentId: agent.id })
    await agents.update({ username, agentId: agent.id, expectedVersion: 1, mcpServerIds: [] })
    await run()
    await run({ sessionKey: 'new', agentId: agent.id })
    assert.deepEqual(catalogReads, [{ username, ids: ['docs'] }, { username, ids: ['docs'] }])
  })

  test('a missing pinned snapshot never grants newer MCP bindings, even on subsequent turns', async () => {
    const username = 'zhangsan'
    const agent = await agents.create({ username, name: 'x' })
    await run({ agentId: agent.id })
    await agents.update({ username, agentId: agent.id, expectedVersion: 1, mcpServerIds: ['docs'] })
    await testStorage.mapFor('agent_versions', username).delete(`${agent.id}@1`)
    await run()
    await run()
    assert.deepEqual(catalogReads, [])
    assert.equal((await sessions.load({ username, sessionKey: 'main' })).agentVersion, 1)
  })

  test('角色说明进系统提示，技能只带白名单里的', async () => {
    const agent = await agents.create({
      username: 'zhangsan',
      name: '问数助手',
      systemPrompt: '只读查询，先看表结构再写 SQL',
      skills: ['data-query'],
    })
    const captured = captureSystemPrompt()
    await run({ agentId: agent.id })

    assert.match(captured.systemPrompt, /当前 agent：问数助手/)
    assert.match(captured.systemPrompt, /只读查询，先看表结构再写 SQL/)
    // 技能白名单生效：勾了的在，没勾的不在
    assert.match(captured.systemPrompt, /data-query/)
    assert.doesNotMatch(captured.systemPrompt, /weekly-report/)
  })

  /**
   * 上一条的负向断言（weekly-report 不在）单看是**空过**的：技能段整个没渲染时它也成立。
   * 所以这里反过来钉一次 —— 不选 agent 时两个技能都在，说明技能段确实进来了。
   */
  test('不选 agent 时技能段照旧全量渲染', async () => {
    const captured = captureSystemPrompt()
    await run()

    assert.match(captured.systemPrompt, /data-query/)
    assert.match(captured.systemPrompt, /weekly-report/)
  })

  test('新会话把 agentId 与版本号落库', async () => {
    const agent = await agents.create({ username: 'zhangsan', name: '问数助手', systemPrompt: '角色' })
    await run({ agentId: agent.id })

    const saved = await sessions.load({ username: 'zhangsan', sessionKey: 'main' })
    assert.equal(saved.agentId, agent.id)
    assert.equal(saved.agentVersion, 1)
  })

  test('第二轮沿用会话上钉住的 agent，不再看请求参数', async () => {
    const first = await agents.create({ username: 'zhangsan', name: '问数助手', systemPrompt: '第一版角色' })
    await run({ agentId: first.id })

    // 模拟前端继续传同一个 agentId —— 服务端本来就以存储为准，这里验的是它没丢
    const captured = captureSystemPrompt()
    await run({ agentId: first.id })
    assert.match(captured.systemPrompt, /第一版角色/)
    assert.equal((await sessions.load({ username: 'zhangsan', sessionKey: 'main' })).agentVersion, 1)
  })

  test('积分续聊保留身份和前文，新会话不继承前文', async () => {
    const agent = await agents.create({ username: 'zhangsan', name: '积分专员', systemPrompt: '只处理积分申请。' })
    const captured = captureSystemPrompt('申请用途是什么？')
    await run({ agentId: agent.id, prompt: '我要50积分' })
    await run({ prompt: '生图' })
    assert.deepEqual(captured.messages, [['user', '我要50积分'], ['assistant', '申请用途是什么？'], ['user', '生图']])
    assert.match(captured.systemPrompt, /只处理积分申请/)
    assert.doesNotMatch(captured.systemPrompt, /expert coding assistant/i)
    await run({ agentId: agent.id, sessionKey: 'fresh', prompt: '你好' })
    assert.deepEqual(captured.messages, [['user', '你好']])
    assert.match(captured.systemPrompt, /积分专员/)
  })

  test('没选 agent 时与从前完全一样', async () => {
    const captured = captureSystemPrompt()
    await run()

    assert.doesNotMatch(captured.systemPrompt, /当前 agent/)
    const saved = await sessions.load({ username: 'zhangsan', sessionKey: 'main' })
    assert.equal(saved.agentId, '')
    assert.equal(saved.agentVersion, 0)
  })

  test('agent 被删了按通用 agent 跑，不中断对话', async () => {
    const agent = await agents.create({ username: 'zhangsan', name: '问数助手', systemPrompt: '角色' })
    await agents.remove({ username: 'zhangsan', agentId: agent.id })

    const captured = captureSystemPrompt()
    await run({ agentId: agent.id })

    assert.doesNotMatch(captured.systemPrompt, /问数助手/)
    // 对话本身照常完成 —— 这是"降级而不是报错"的核心
    assert.equal((await sessions.load({ username: 'zhangsan', sessionKey: 'main' })).agentVersion, 0)
  })
})
