import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createAgentRoutes } from '../src/http/routes/agents.js'
import { createRunService } from '../src/agent/run-service.js'
import { createRunDiagnostics } from '../src/telemetry/run-diagnostics.js'
import { createPrismaClient } from '../src/persistence/prisma.js'

const logger = { child() { return this }, info() {}, warn() {}, debug() {} }
const list = (route, username) => route({ req: { method: 'GET' }, url: new URL('http://localhost/v1/agents?username=other'), subject: { username }, sendJson: (_, status, body) => { assert.equal(status, 200); return body } })

test('one owner-scoped lookup per catalog, names only; unavailable is distinct from zero', async () => {
  let reads = [], offline = false
  const route = createAgentRoutes({
    agents: { enabled: true, list: ({ username }) => ['used', 'new'].map(id => ({ id, connectorIds: ['hidden', 'ok'], skillIds: ['lost', 'mine'], knowledgeBaseIds: [username] })) },
    mcp: { listAvailable({ username }) { reads.push(['mcp', username]); if (offline) throw Error(); return [{ id: 'ok', name: 'Docs', credential: 'secret' }] } },
    runService: { listSkills({ username }) { reads.push(['skills', username]); if (offline) throw Error(); return [{ name: 'mine', displayName: 'My skill' }] } },
    diagnostics: createRunDiagnostics({ cloudTaskRun: { groupBy({ where }) {
      reads.push(['usage', where.username]); if (offline) throw Error()
      assert.deepEqual(where.OR, [{ chatAgentId: { not: null } }, { source: { not: 'cron' } }])
      return [['used', 2], ['', 3], [null, 8]].map(([chatAgentId, total]) => ({ chatAgentId, _count: { _all: total } }))
    } } }, logger),
  })
  const { agents, presetUsageCount, usageHistoryPartial } = await list(route, 'alice')
  assert.equal(usageHistoryPartial, true)
  assert.deepEqual(reads, [['usage', 'alice'], ['mcp', 'alice'], ['skills', 'alice']])
  assert.equal(presetUsageCount, 3)
  assert.deepEqual(agents[0], {
    id: 'used',
    author: 'alice',
    authorIdentity: { id: 'alice', displayName: '未知用户', avatarUrl: '' },
    usageCount: 2,
    resources: { connectors: ['Docs'], skills: ['My skill'], knowledgeBaseIds: ['alice'] },
  })
  assert.equal(agents[1].usageCount, 0)
  offline = true
  const other = await list(route, 'bob')
  assert.equal(other.presetUsageCount, null)
  assert.equal(other.agents[0].usageCount, null)
  assert.deepEqual(other.agents[0].resources, { connectors: null, skills: null, knowledgeBaseIds: ['bob'] })
})

test('started runs snapshot effective session agent, not request hints; quota rejection does not start', async () => {
  const starts = []
  let denied = false
  const service = createRunService({ config: { limits: { maxConcurrentRuns: 5, maxRunsPerUser: 2 } }, logger,
    diagnostics: { start(row) { starts.push(row) }, event() {}, finish() {} },
    quota: { enabled: true, assert() { if (denied) throw Error('quota') } },
    store: { load: ({ sessionKey }) => sessionKey === 'pinned' ? { agentId: 'bound' } : null },
    agents: { enabled: true, resolveForRun: ({ agentId }) => agentId === 'bound' ? { id: agentId } : null },
    broker: { getLlmAccess() { throw Error('model offline') } },
  })
  for (const [sessionKey, source, subjectSource] of [['pinned', 'cron', 'dev'], ['new', 'web', 'dev'], ['pinned', 'cron', 'cron']]) {
    await assert.rejects(service.execute({ subject: { username: 'alice', source: subjectSource }, sessionKey, agentId: 'missing', source }), /model offline/)
  }
  denied = true
  await assert.rejects(service.execute({ subject: { username: 'alice' } }), /quota/)
  assert.deepEqual(starts.map(row => row.chatAgentId), ['bound', '', null])
  assert.equal(new Set(starts.map(row => row.runId)).size, 3)
})

// Opt in with a migrated test database. Only randomized fixture owners are written/deleted.
test('Postgres counts retained run IDs, not events, across isolated owners and preset', { skip: !process.env.AGENT_USAGE_TEST_DB }, async t => {
  const client = createPrismaClient({ config: { database: { url: process.env.AGENT_USAGE_TEST_DB } }, logger })
  const owner = randomUUID(), other = randomUUID(), d = createRunDiagnostics(client, logger)
  t.after(async () => { try { await client.cloudTaskRun.deleteMany({ where: { username: { in: [owner, other] } } }) } finally { await client.$disconnect() } })
  const start = async (username, chatAgentId, source = 'web') => {
    const runId = randomUUID()
    await d.start({ runId, username, sessionKey: 'same', source, chatAgentId })
    return runId
  }
  assert.deepEqual(await d.agentUsageCounts(owner), { counts: new Map(), usageHistoryPartial: false })
  const id = await start(owner, 'agent')
  await d.event(id, 'sse_gap'); await d.event(id, 'sse_gap'); await d.finish(id, 'ABORTED')
  await start(owner, 'agent'); await start(owner, ''); await start(owner, null, 'cron'); await start(other, 'agent')
  assert.deepEqual(await d.agentUsageCounts(owner), { counts: new Map([['agent', 2], ['', 1]]), usageHistoryPartial: false })
  assert.deepEqual(await d.agentUsageCounts(other), { counts: new Map([['agent', 1]]), usageHistoryPartial: false })
  await client.cloudTaskRun.delete({ where: { runId: id } })
  assert.equal((await d.agentUsageCounts(owner)).counts.get('agent'), 1)
  await start(other, null) // legacy unattributed chat: no guessing from current bindings
  await start(other, 'new')
  assert.deepEqual(await d.agentUsageCounts(other), { counts: new Map([['agent', 1], ['new', 1]]), usageHistoryPartial: true })
  assert.deepEqual(await d.agentUsageCounts(owner), { counts: new Map([['agent', 1], ['', 1]]), usageHistoryPartial: false })
})
