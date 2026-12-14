import test from 'node:test'
import assert from 'node:assert/strict'
import { auditFilterParams, diffBeforeAfter, formatAuditDuration } from '../src/lib/audit.js'

// Run with: node --test web/test/audit.test.js

test('empty filters are omitted, page and pageSize always present', () => {
  const params = auditFilterParams('operations', {
    operator: '  ', objectType: '', object: '', action: '', startTime: '', endTime: '',
  })
  assert.deepEqual(params, { page: 1, pageSize: 20 })
})

test('filters are trimmed and kept per mode', () => {
  const operations = auditFilterParams('operations', {
    operator: '  lrx  ', objectType: 'account_role', object: ' alice ', action: 'role_change',
    startTime: '', endTime: '',
  }, { page: 3, pageSize: 20 })
  assert.deepEqual(operations, {
    operator: 'lrx', objectType: 'account_role', object: 'alice', action: 'role_change',
    page: 3, pageSize: 20,
  })
  // 任务运行只认自己那几个键：把 operations 的对象字段递进来不该被带出去
  const taskRuns = auditFilterParams('taskRuns', {
    operator: 'lrx', objectType: 'account', taskId: 'cron_1', taskType: 'scheduled', status: 'failed',
  })
  assert.deepEqual(taskRuns, {
    operator: 'lrx', taskId: 'cron_1', taskType: 'scheduled', status: 'failed',
    page: 1, pageSize: 20,
  })
})

test('datetime-local values become ISO 8601 UTC strings', () => {
  const params = auditFilterParams('operations', {
    startTime: '2026-12-14T08:30', endTime: '2026-12-15T00:00',
  })
  assert.equal(params.startTime, new Date('2026-12-14T08:30').toISOString())
  assert.equal(params.endTime, new Date('2026-12-15T00:00').toISOString())
  assert.match(params.startTime, /Z$/)
})

test('unparsable times are dropped instead of sent as Invalid Date', () => {
  const params = auditFilterParams('taskRuns', { startTime: 'not-a-time', endTime: '2026-13-45T99:99' })
  assert.equal('startTime' in params, false)
  assert.equal('endTime' in params, false)
})

test('diff merges keys, sorts them and keeps nulls', () => {
  const rows = diffBeforeAfter({ role: 'user', group: 'g1' }, { role: 'admin', group: 'g1' })
  assert.deepEqual(rows, [
    { field: 'group', before: 'g1', after: 'g1' },
    { field: 'role', before: 'user', after: 'admin' },
  ])
})

test('diff shows added and removed fields on their own side', () => {
  assert.deepEqual(diffBeforeAfter({}, { disabled: true }), [
    { field: 'disabled', before: null, after: true },
  ])
  assert.deepEqual(diffBeforeAfter({ group: 'g1' }, {}), [
    { field: 'group', before: 'g1', after: null },
  ])
})

test('diff keeps explicit nulls and tolerates both sides null', () => {
  assert.deepEqual(diffBeforeAfter(null, null), [])
  assert.deepEqual(diffBeforeAfter({ quota: null }, { quota: null }), [
    { field: 'quota', before: null, after: null },
  ])
  assert.deepEqual(diffBeforeAfter({ quota: 100 }, { quota: null }), [
    { field: 'quota', before: 100, after: null },
  ])
})

test('diff renders object values without losing them', () => {
  const [row] = diffBeforeAfter({ scope: ['a'] }, { scope: ['a', 'b'] })
  assert.deepEqual(row, { field: 'scope', before: ['a'], after: ['a', 'b'] })
})

test('duration formatting', () => {
  assert.equal(formatAuditDuration(0), '0 毫秒')
  assert.equal(formatAuditDuration(420), '420 毫秒')
  assert.equal(formatAuditDuration(3200), '3.2 秒')
  assert.equal(formatAuditDuration(59999), '60.0 秒')
  assert.equal(formatAuditDuration(60000), '1 分 0 秒')
  assert.equal(formatAuditDuration(125000), '2 分 5 秒')
  // 缺失与非法值都给 —，与「0 毫秒」区分开：后者是一次真跑完了的运行
  assert.equal(formatAuditDuration(null), '—')
  assert.equal(formatAuditDuration(undefined), '—')
  assert.equal(formatAuditDuration(-1), '—')
  assert.equal(formatAuditDuration('abc'), '—')
})
