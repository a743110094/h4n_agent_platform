import test from 'node:test'
import assert from 'node:assert/strict'
import { createRunDiagnostics } from '../src/telemetry/run-diagnostics.js'
import { createAccountRoutes } from '../src/http/routes/accounts.js'

function fixture() {
  let run, usage = null, warnings = 0, expiry
  const rows = []
  const client = {
    cloudTaskRun: {
      create({ data }) { run = data }, update({ data }) { Object.assign(run, data) },
      findFirst({ where, select }) { return where.runId === run.runId && (!where.username || where.username === run.username) ? Object.fromEntries(Object.keys(select).map(k => [k, run[k]])) : null },
    },
    runEvent: {
      create({ data }) { rows.push({ ...data, seq: BigInt(rows.length + 1) }) },
      findMany({ where, take }) { return rows.filter(r => r.seq > (where.seq?.gt ?? 0n)).slice(0, take) },
      deleteMany({ where }) { expiry = where.occurredAt.lt },
    }, usage: { findUnique: () => usage },
  }
  const d = createRunDiagnostics(client, { warn() { warnings++ } })
  d.start({ runId: 'r', username: 'alice', traceId: 't' })
  return { d, client, rows, ledger: value => { usage = value }, warnings: () => warnings, expiry: () => expiry }
}

test('ordered owner timeline, exact cursor, usage reconciliation and safe details', async () => {
  const { d, ledger } = fixture()
  for (const input of [3, 4]) d.event('r', 'usage', { input, output: 0, cacheRead: 1, cacheWrite: 2, prompt: 'secret' })
  d.event('r', 'tool_call', { toolName: 'bash', args: 'secret' })
  d.event('r', 'sse_gap', { token: 'secret' })
  await d.finish('r')
  const page = params => d.page('r', 'alice', new URLSearchParams(params))
  assert.equal((await page()).usage, null)
  ledger({ inputTokens: 0n, outputTokens: 0n, cacheReadTokens: 0n })
  assert.equal((await page()).usage.input, 0)
  ledger({ inputTokens: 7n, outputTokens: 0n, cacheReadTokens: 2n })
  const first = await page('limit=2'), last = await page(`afterSeq=${first.nextCursor}`)
  assert.equal(first.usage.input, first.events.reduce((sum, e) => sum + e.details.input, 0))
  // 三个 token 字段互斥，cacheWrite 必须留下来：丢掉它，这次请求的真实 prompt 量就凑不出来
  assert.equal(first.events[0].details.cacheWrite, 2)
  assert.equal(first.run.traceId, 't')
  assert.deepEqual(last.events.map(e => e.eventType), ['tool_call', 'sse_gap'])
  assert.equal(last.events[1].source, 'platform')
  assert.equal(last.nextCursor, null)
  assert.ok(!JSON.stringify([first, last]).includes('secret'))
  await assert.rejects(d.page('r', 'bob', new URLSearchParams()), { code: 'NOT_FOUND' })
  await assert.rejects(page('afterSeq=9223372036854775808'), { code: 'BAD_REQUEST' })
})

test('collection failure does not poison later writes; cleanup targets old events', async () => {
  const { d, client, warnings, expiry } = fixture()
  client.runEvent.create = () => { throw Error('offline') }
  await d.event('r', 'error', { code: 'unknown-secret' })
  await d.finish('r', 'unknown-secret')
  assert.equal(warnings(), 1)
  assert.equal((await d.page('r', null, new URLSearchParams())).run.errorCode, 'INTERNAL')
  await d.cleanup()
  assert.ok(Math.abs(Date.now() - expiry() - 30 * 86400000) < 1000)
})

test('admin lookup requires admin role before reading another owner’s timeline', async () => {
  const { d } = fixture()
  await d.finish('r')
  const route = createAccountRoutes({ diagnostics: d, users: { get: name => ({ role: name === 'root' ? 'admin' : 'user' }) } })
  const call = username => route({ req: { method: 'GET' }, url: new URL('http://localhost/v1/admin/runs/r/diagnostics'), subject: { username }, sendJson: (_, status, data) => ({ status, data }) })
  await assert.rejects(call('bob'), { code: 'FORBIDDEN' })
  assert.equal((await call('root')).data.run.runId, 'r')
})
