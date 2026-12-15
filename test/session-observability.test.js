import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRunDiagnostics } from '../src/telemetry/run-diagnostics.js'
import { createPrismaClient } from '../src/persistence/prisma.js'

test('session refresh, partial coverage, stable pagination and owner/session isolation', { skip: !process.env.OBSERVABILITY_TEST_DATABASE }, async () => {
  const db = createPrismaClient({ config: { database: { url: process.env.DATABASE_URL } }, logger: console }), prefix = randomUUID(), owner = `${prefix}-a`, other = `${prefix}-b`
  const service = createRunDiagnostics(db, console), startedAt = new Date()
  const get = (user, key, params = {}) => service.session(user, key, new URLSearchParams(params))
  try {
    await db.cloudTaskRun.createMany({ data: [0,1,2,3,4].map(i => ({ runId: `${prefix}-${i}`, username: i === 4 ? other : owner, sessionKey: i === 3 ? 'second' : 'first', source: 'test', status: 'ok', startedAt })) })
    await db.usage.createMany({ data: [0,2,3,4].map(i => ({ runId: `${prefix}-${i}`, username: i === 4 ? other : owner, inputTokens: 3, outputTokens: 5, cacheReadTokens: 7 })) })
    const first = await get(owner, 'first', { limit: 2 }), next = await get(owner, 'first', { limit: 2, cursor: first.nextCursor })
    assert.deepEqual(first.summary, { runs: '3', covered: '2', input: '6', output: '10', cacheRead: '14' }); assert.deepEqual(next.summary, first.summary)
    const refresh = await get(owner, 'first'); assert.deepEqual(refresh.runs, [...first.runs, ...next.runs]); assert.equal(next.nextCursor, null)
    for (const r of refresh.runs) assert.equal((await service.page(r.runId, owner, new URLSearchParams())).run.runId, r.runId)
    assert.deepEqual((await get(owner, 'second')).runs.map(r => r.runId), [`${prefix}-3`]); assert.deepEqual((await get(other, 'first')).runs.map(r => r.runId), [`${prefix}-4`])
    await assert.rejects(service.page(refresh.runs[0].runId, other, new URLSearchParams()))
  } finally {
    try { for (const model of [db.usage, db.cloudTaskRun]) await model.deleteMany({ where: { username: { in: [owner, other] } } }) } finally { await db.$disconnect() }
  }
})
