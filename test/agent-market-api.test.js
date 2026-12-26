import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentStore } from '../src/agents/store.js'
import { Errors } from '../src/errors.js'
import { createServer } from '../src/http/server.js'
import { createRunDiagnostics } from '../src/telemetry/run-diagnostics.js'
import { createMemoryStorage } from './helpers/memory-storage.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return this } }
const directory = '/v1/agent-market'
const toggle = '/v1/admin/agent-market/featured'

test('Hot aggregates attributed runs across owners, ranks positive visible entries with stable ties', async () => {
  const ids = ['', ...'abcdefg'.split('').map(c => `market_${c}`)]
  const counts = [3, 2, 2, 2, 2, 2, 50, 0]
  const diagnostics = createRunDiagnostics({ cloudTaskRun: { groupBy(query) {
    assert.deepEqual(query, { by: ['chatAgentId'], where: { chatAgentId: { in: ids } }, _count: { _all: true } })
    return ids.map((chatAgentId, i) => ({ chatAgentId, _count: { _all: counts[i] } })).reverse()
  } } }, logger)
  assert.deepEqual([...await diagnostics.hotMarketIds(ids)], ['market_f', '', 'market_a', 'market_b', 'market_c'])
  counts.fill(0)
  assert.equal((await diagnostics.hotMarketIds(ids)).size, 0)
})

test('authenticated market: publication ownership, current admin role, safe fields and independent badges', async t => {
  const config = { auth: { mode: 'dev' }, agents: { enabled: true }, limits: { bodyLimitBytes: 65536 }, webUi: false }
  const agents = createAgentStore({ storage: createMemoryStorage(), config, logger })
  const now = Date.UTC(2026, 0, 16), fortnight = 14 * 86400000
  const clock = t.mock.method(Date, 'now', () => now - fortnight)
  const draft = await agents.create({ username: 'owner', name: 'Writer', systemPrompt: 'secret', starterPrompts: ['public', 'private'], knowledgeBaseIds: ['kb'] })
  const privateDraft = await agents.create({ username: 'owner', name: 'Private' })
  const marketId = `market_${draft.id}`, publication = `/v1/agents/${draft.id}/publication`
  const roles = new Map([['mod', 'admin']])
  const profiles = new Map([
    ['owner', { username: 'owner', nickname: '作者小艾', fullName: '艾丽丝', email: 'owner@example.com' }],
    ['viewer', { username: 'viewer', fullName: '普通访客' }],
    ['mod', { username: 'mod', fullName: '市场管理员' }],
  ])
  const userStore = {
    get: username => profiles.get(username) ? { ...profiles.get(username), role: roles.get(username) || 'user' } : null,
    getMany: async usernames => usernames.map(username => (
      profiles.has(username) ? { ...profiles.get(username), role: roles.get(username) || 'user' } : null
    )).filter(Boolean),
  }
  const store = createMemorySessionStore()
  await store.save({ username: 'viewer', sessionKey: 's', sessionId: 'sid', jsonl: '', entryCount: 0 })
  const app = createServer({ config, agents, store, logger, runService: { snapshot: () => ({ activeRuns: 0 }) },
    users: userStore,
    identity: { resolve(req) {
      if (!req.headers.authorization) throw Errors.unauthenticated('Login required')
      return { username: req.headers.authorization, role: 'admin' } // subject role is NOT authoritative
    } }, diagnostics: {
      agentUsageCounts: username => ({ counts: new Map([[marketId, username === 'owner' ? 0 : 2], [privateDraft.id, 999], ['', 1]]), usageHistoryPartial: true }),
      hotMarketIds(ids) {
        assert.ok(ids.every(id => id === '' || id === marketId))
        return new Set(ids)
      },
    },
  })
  await app.listen(0)
  t.after(() => app.close({ timeoutMs: 500 }))
  async function call(path, username, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}${path}`, {
      method, headers: username ? { authorization: username, 'content-type': 'application/json' } : {}, body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  for (const [path, method] of [[directory, 'GET'], [publication, 'POST'], [publication, 'DELETE'], [toggle, 'PATCH']]) {
    assert.equal((await call(path, null, method)).status, 401)
  }
  assert.equal((await call(publication, 'viewer', 'POST', { username: 'owner', version: 1 })).status, 404)
  assert.equal((await call(publication, 'owner', 'POST', {})).status, 400)
  assert.equal((await call(publication, 'owner', 'POST', { version: 1 })).status, 200)
  await agents.update({ username: 'owner', agentId: draft.id, expectedVersion: 1, name: 'New draft' })
  assert.equal((await call(publication, 'owner', 'POST', { version: 1 })).status, 409)
  assert.equal((await call(publication, 'viewer', 'DELETE', { username: 'owner' })).status, 404)
  const body = { id: marketId, featured: true, username: 'mod', role: 'admin' }
  assert.equal((await call(toggle, 'viewer', 'PATCH', body)).status, 403)
  assert.equal((await call(toggle, 'mod', 'PATCH', { ...body, featured: 'yes' })).status, 400)
  assert.equal((await call(toggle, 'mod', 'PATCH', body)).status, 200)
  assert.equal((await call(toggle, 'mod', 'PATCH', { id: '', featured: true })).status, 200)
  roles.delete('mod')
  assert.equal((await call(toggle, 'mod', 'PATCH', body)).status, 403)
  clock.mock.mockImplementation(() => now)
  const { data } = await call(directory, 'owner')
  assert.deepEqual(Object.keys(data).sort(), ['agents', 'requestId', 'usageHistoryPartial'])
  assert.equal(data.usageHistoryPartial, true)
  assert.equal(data.agents.length, 2)
  const [preset, published] = data.agents
  assert.deepEqual(published, { id: marketId, sourceAgentId: draft.id, author: 'owner', authorIdentity: { id: 'owner', displayName: '作者小艾', avatarUrl: '' }, name: 'Writer', domain: '', tags: [], description: '', taskExample: 'public', createdAt: now - fortnight, currentVersion: 1, usageCount: 0, hot: true, featured: true, isNew: true, isMine: true })
  assert.deepEqual(preset, { id: '', sourceAgentId: '', author: '平台', authorIdentity: { id: '', displayName: '平台', avatarUrl: '' }, name: '通用智能体', domain: '日常办公', tags: ['内容整理', '写作', '任务拆解'], description: '把零散信息整理成清晰的文稿、待办或行动建议。', taskExample: '把这段会议纪要整理成行动清单，列出负责人和待确认事项。', createdAt: null, currentVersion: 0, usageCount: 1, hot: true, featured: true, isNew: false, isMine: false })
  assert.equal('email' in published.authorIdentity, false)
  for (const [stamp, isNew] of [[now + 1, false], [now - fortnight, true], [now - fortnight - 1, false]]) {
    clock.mock.mockImplementation(() => stamp)
    const card = (await call(directory + '?username=owner', 'viewer')).data.agents[1]
    assert.deepEqual(card, { ...published, usageCount: 2, isMine: false, isNew })
  }
  const detail = (await call(`/v1/agents/${marketId}`, 'viewer')).data.agent
  assert.deepEqual(detail, Object.fromEntries(Object.entries(published).filter(([key]) => !['usageCount', 'hot', 'isNew', 'isMine'].includes(key))))
  assert.equal((await call(`/v1/agents/${marketId}?version=2`, 'viewer')).status, 404)
  const bind = () => call('/v1/sessions/s', 'viewer', 'PATCH', { agentId: marketId })
  assert.equal((await bind()).data.session.agentVersion, 1)
  roles.set('mod', 'admin')
  assert.equal((await call(toggle, 'mod', 'PATCH', { id: marketId, featured: false })).status, 200)
  clock.mock.mockImplementation(() => now + 1)
  assert.equal((await call(publication, 'owner', 'POST', { version: 2 })).status, 200)
  assert.deepEqual((await call(directory, 'owner')).data.agents[1], { ...published, name: 'New draft', currentVersion: 2, featured: false, isNew: false })
  assert.equal((await call(publication, 'owner', 'DELETE')).status, 200)
  assert.equal((await bind()).status, 404)
  assert.equal((await call(`/v1/agents/${marketId}`, 'viewer')).status, 404)
  assert.equal((await call(directory, 'viewer')).data.agents.length, 1)
})
