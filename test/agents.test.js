/**
 * Agent profile：版本历史 + 乐观锁。
 *
 * 重点：
 *   1. **每次保存都留一版** —— 改坏了要能读回上一版，而不是"改了就没了"
 *   2. **版本对不上就拒绝** —— 两个标签页同时改，后提交的不该静默赢掉
 *   3. **不传 version 就报错** —— "不传就当覆盖"正是要消灭的行为
 *   4. **归属不可被请求体改写** —— 与项目同一条规矩
 *   5. **降级而不是报错** —— agent 被删/快照缺失时按通用 agent 跑
 */
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { createAgentStore, VersionConflictError } from '../src/agents/store.js'
import { agentSystemPrompt, selectAgentSkills, selectAgentTools } from '../src/agents/prompt.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const testStorage = createMemoryStorage()
beforeEach(() => testStorage.reset())

const silentLogger = { info() {}, warn() {}, error() {}, debug() {} }

const makeStore = () => createAgentStore({
  storage: testStorage,
  config: { agents: { enabled: true } },
  logger: silentLogger,
})

test('market snapshots are owner-published, durable, and independently projected', async () => {
  const agents = makeStore()
  const created = await agents.create({ username: 'alice', name: 'Public', systemPrompt: 'secret',
    starterPrompts: ['Example'], knowledgeBaseIds: ['private'], mcpServerIds: ['private'], skills: ['private'] })
  const args = { username: 'alice', agentId: created.id, version: 1 }
  const id = `market_${created.id}`
  assert.deepEqual(await agents.listMarket(), [])
  await assert.rejects(agents.publish({ ...args, username: 'bob' }), { status: 404 })
  await assert.rejects(agents.publish({ ...args, version: 0 }), { status: 400 })
  await assert.rejects(agents.publish({ ...args, version: 2 }), { status: 409 })
  const card = await agents.publish(args)
  assert.deepEqual(card, { id, sourceAgentId: created.id, author: 'alice', name: 'Public', description: '',
    domain: '', tags: [], taskExample: 'Example', createdAt: created.createdAt, currentVersion: 1, featured: false })
  await agents.update({ ...args, expectedVersion: 1, name: 'Draft' })
  await testStorage.mapFor('agent_versions', 'alice').delete(`${created.id}@1`)
  assert.deepEqual(await makeStore().listMarket(), [card])
  const runtime = await agents.resolveForRun({ username: 'bob', agentId: id })
  assert.equal(runtime.id, id)
  assert.equal(runtime.systemPrompt, 'secret')
  assert.deepEqual(runtime.knowledgeBaseIds, [])
  await agents.setMarketFeatured({ id: '', featured: true })
  await agents.setMarketFeatured({ id, featured: true })
  assert.equal(await makeStore().presetFeatured(), true)
  assert.deepEqual(await agents.publish({ ...args, version: 2 }), { ...card, name: 'Draft', currentVersion: 2, featured: true })
  // Simulate a legacy cross-owner source ID collision, not just an absent private head.
  for (const [collection, key] of [['agents', created.id], ['agent_versions', `${created.id}@2`]]) {
    await testStorage.mapFor(collection, 'bob').put(key, await testStorage.mapFor(collection, 'alice').get(key))
  }
  await assert.rejects(agents.publish({ ...args, username: 'bob', version: 2 }), { status: 409 })
  await assert.rejects(agents.unpublish({ ...args, username: 'bob' }), { status: 404 })
  await agents.remove(args)
  assert.deepEqual(await agents.listMarket(), [])
  await assert.rejects(agents.resolveForRun({ username: 'bob', agentId: id }), { status: 404 })
  await assert.rejects(agents.publish({ ...args, username: 'bob', version: 2 }), { status: 409 })
})

describe('增删改查', () => {
  test('建了能查到，列表按最近更新排序', async () => {
    const agents = makeStore()
    const first = await agents.create({ username: 'u1', name: '问数' })
    await new Promise((resolve) => setTimeout(resolve, 2))
    const second = await agents.create({ username: 'u1', name: '写作' })

    const list = await agents.list({ username: 'u1' })
    assert.deepEqual(list.map((a) => a.id), [second.id, first.id])
    assert.equal(list[0].currentVersion, 1)
  })

  test('按 username 隔离：别人的 agent 读不到、列不出', async () => {
    const agents = makeStore()
    const mine = await agents.create({ username: 'u1', name: '问数' })

    assert.equal(await agents.get({ username: 'u2', agentId: mine.id }), null)
    assert.deepEqual(await agents.list({ username: 'u2' }), [])
  })

  test('名字不能为空', async () => {
    const agents = makeStore()
    await assert.rejects(() => agents.create({ username: 'u1', name: '   ' }), /不能为空/)
  })

  test('技能与工具白名单去重并裁到上限', async () => {
    const agents = makeStore()
    const made = await agents.create({
      username: 'u1', name: 'x', skills: ['a', 'a', 'b'], tools: ['bash', 'bash'],
    })
    assert.deepEqual(made.skills, ['a', 'b'])
    assert.deepEqual(made.tools, ['bash'])
  })
})

describe('版本历史', () => {
  test('每次保存留一版，旧版能按 version 读回', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'v1', systemPrompt: '第一版' })

    const updated = await agents.update({
      username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: '第二版',
    })
    assert.equal(updated.currentVersion, 2)

    const old = await agents.get({ username: 'u1', agentId: made.id, version: 1 })
    assert.equal(old.content.systemPrompt, '第一版')

    const now = await agents.get({ username: 'u1', agentId: made.id })
    assert.equal(now.content.systemPrompt, '第二版')
  })

  test('没改的字段从上一版继承，不会被清空', async () => {
    const agents = makeStore()
    const made = await agents.create({
      username: 'u1', name: 'x', systemPrompt: '角色', skills: ['s1'], tools: ['bash'],
    })
    await agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, description: '补个说明' })

    const now = await agents.get({ username: 'u1', agentId: made.id })
    assert.equal(now.content.description, '补个说明')
    assert.equal(now.content.systemPrompt, '角色')
    assert.deepEqual(now.content.skills, ['s1'])
    assert.deepEqual(now.content.tools, ['bash'])
    assert.equal(now.content.name, 'x')
  })

  test('head-only summaries retain omitted IDs and honor explicit replacements', async (t) => {
    const agents = makeStore()
    const username = 'u1'
    const { id } = await agents.create({ username, name: 'x', mcpServerIds: ['db'], skills: ['read'], knowledgeBaseIds: [' kb ', 'kb'] })
    await agents.update({ username, agentId: id, expectedVersion: 1, skills: [], description: 'new' })
    await agents.update({ username, agentId: id, expectedVersion: 2, mcpServerIds: ['docs'] })
    const maps = t.mock.method(testStorage, 'mapFor')
    const [summary] = await agents.list({ username })
    assert.deepEqual(maps.mock.calls.map(call => call.arguments), [['agents', username]])
    assert.deepEqual(summary.connectorIds, ['docs'])
    assert.deepEqual(summary.skillIds, [])
    assert.deepEqual(summary.knowledgeBaseIds, ['kb'])
  })

  test('legacy heads project real snapshot data before and after a profile edit', async () => {
    const agents = makeStore()
    const username = 'u1'
    const id = 'a_legacy'
    // Previous-generation heads already cached the card, but not the filter IDs.
    await testStorage.mapFor('agents', username).put(id, { id, name: '旧', currentVersion: 2, domain: '', tags: [], taskExample: '真实任务', connectorCount: 2 })
    await testStorage.mapFor('agent_versions', username).put(`${id}@1`, { skills: ['outdated'] })
    await testStorage.mapFor('agent_versions', 'u2').put(`${id}@2`, { skills: ['other-owner'] })
    await testStorage.mapFor('agent_versions', username).put(`${id}@2`, {
      skills: ['read'], knowledgeBaseIds: ['docs'], connectorConfig: { token: 'secret' },
      version: 2, name: '旧', starterPrompts: ['真实任务', '下一项'], mcpServerIds: ['a', 'b'], systemPrompt: 'private',
    })
    const [before] = await agents.list({ username })
    assert.deepEqual(before.connectorIds, ['a', 'b'])
    assert.deepEqual(before.skillIds, ['read'])
    assert.deepEqual(before.knowledgeBaseIds, ['docs'])
    assert.ok(!('connectorConfig' in before))
    assert.equal(before.domain, '')
    assert.deepEqual(before.tags, [])
    assert.equal(before.taskExample, '真实任务')
    assert.equal(before.connectorCount, 2)
    assert.ok(!('systemPrompt' in before))
    await agents.update({ username, agentId: id, expectedVersion: 2, domain: '业务', tags: ['规划'] })
    const [after] = await agents.list({ username })
    assert.equal(after.domain, '业务')
    assert.deepEqual(after.tags, ['规划'])
    assert.equal(after.taskExample, before.taskExample)
    assert.deepEqual(after.connectorIds, before.connectorIds)
    assert.deepEqual(after.skillIds, before.skillIds)
    assert.deepEqual(after.knowledgeBaseIds, before.knowledgeBaseIds)
    assert.equal(after.connectorCount, before.connectorCount)
    const historical = await agents.get({ username, agentId: id, version: 2 })
    assert.equal(historical.content.domain, '')
    assert.deepEqual(historical.content.tags, [])
  })

  test('只改归档不开新版本', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x' })
    const archived = await agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, archived: true })

    assert.equal(archived.archived, true)
    assert.equal(archived.currentVersion, 1)
    // 归档之后默认列表里看不到，带上 includeArchived 才看得到
    assert.deepEqual(await agents.list({ username: 'u1' }), [])
    assert.equal((await agents.list({ username: 'u1', includeArchived: true })).length, 1)
  })
})

describe('乐观锁', () => {
  test('不传 version 直接拒绝', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x' })
    await assert.rejects(
      () => agents.update({ username: 'u1', agentId: made.id, systemPrompt: '改' }),
      /必须带上 version/,
    )
  })

  test('version 落后时抛冲突，并给出当前版本号', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x' })
    await agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: 'A' })

    await assert.rejects(
      () => agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: 'B' }),
      (error) => {
        assert.ok(error instanceof VersionConflictError)
        assert.equal(error.currentVersion, 2)
        return true
      },
    )
    // 冲突的那次不能改坏已有的内容
    const now = await agents.get({ username: 'u1', agentId: made.id })
    assert.equal(now.content.systemPrompt, 'A')
    assert.equal(now.head.currentVersion, 2)
  })

  test('并发两次修改只有一次成功', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x' })

    const results = await Promise.allSettled([
      agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: 'A' }),
      agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: 'B' }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    const rejected = results.find((r) => r.status === 'rejected')
    assert.ok(rejected.reason instanceof VersionConflictError)
  })

  test('更新不存在的 agent 返回 null', async () => {
    const agents = makeStore()
    assert.equal(
      await agents.update({ username: 'u1', agentId: 'a_nope', expectedVersion: 1, name: 'x' }),
      null,
    )
  })
})

describe('删除', () => {
  test('删完连版本快照一起没了，读不回来', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x' })
    await agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: 'A' })

    assert.equal(await agents.remove({ username: 'u1', agentId: made.id }), true)
    assert.equal(await agents.get({ username: 'u1', agentId: made.id }), null)
    assert.equal(await agents.get({ username: 'u1', agentId: made.id, version: 1 }), null)
  })
})

describe('run 期解析（降级而不报错）', () => {
  test('没传 agentId 走通用', async () => {
    const agents = makeStore()
    assert.equal(await agents.resolveForRun({ username: 'u1', agentId: '' }), null)
  })

  test('agent 被删了走通用，不抛错', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x' })
    await agents.remove({ username: 'u1', agentId: made.id })
    assert.equal(await agents.resolveForRun({ username: 'u1', agentId: made.id }), null)
  })

  test('钉住的版本还能取到最新版的内容', async () => {
    const agents = makeStore()
    const made = await agents.create({ username: 'u1', name: 'x', systemPrompt: '第一版' })
    await agents.update({ username: 'u1', agentId: made.id, expectedVersion: 1, systemPrompt: '第二版' })

    const first = await agents.resolveForRun({ username: 'u1', agentId: made.id, version: 1 })
    assert.equal(first.systemPrompt, '第一版')
    assert.equal(first.version, 1)
  })
})

describe('进系统提示与白名单', () => {
  const agent = {
    name: '问数', version: 2, description: '查库专用', systemPrompt: '只读，先看表结构',
  }

  test('角色说明带名字与版本，空提示不产生段落', () => {
    const text = agentSystemPrompt(agent)
    assert.match(text, /问数（v2）/)
    assert.match(text, /只读，先看表结构/)
    assert.equal(agentSystemPrompt({ name: 'x', systemPrompt: '' }), '')
  })

  test('技能白名单为空 = 一个都不带，而不是全带', () => {
    const all = [{ name: 'a' }, { name: 'b' }]
    assert.deepEqual(selectAgentSkills(all, { skills: [] }), [])
    assert.deepEqual(selectAgentSkills(all, { skills: ['b'] }), [{ name: 'b' }])
    // 没有 agent 时不动原列表
    assert.deepEqual(selectAgentSkills(all, null), all)
  })

  test('工具白名单只能收窄', () => {
    const tools = [{ name: 'bash' }, { name: 'artifact' }]
    assert.deepEqual(selectAgentTools(tools, { tools: ['bash'] }), [{ name: 'bash' }])
    // 列出不存在的工具不会凭空造出来
    assert.deepEqual(selectAgentTools(tools, { tools: ['nope'] }), [])
  })
})
