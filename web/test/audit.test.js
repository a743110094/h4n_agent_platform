import test from 'node:test'
import assert from 'node:assert/strict'
import { auditFilterParams, diffBeforeAfter, formatAuditDuration, pageAuditEvents } from '../src/lib/audit.js'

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

test('settings mode sends limit, never page/pageSize', () => {
  // 旧 /v1/admin/audit 只认 limit。带上 page/pageSize 不会报错，只会被静默忽略 ——
  // 于是界面以为自己翻到了第 3 页，而服务端每次都回第一页。
  const params = auditFilterParams('settings', { actor: ' lrx ', action: 'admin.settings.write', from: '', to: '' }, { limit: 21 })
  assert.deepEqual(params, { actor: 'lrx', action: 'admin.settings.write', limit: 21 })
  assert.equal('page' in params, false)
  assert.equal('pageSize' in params, false)
})

test('settings mode converts from/to to ISO UTC and keeps its own key names', () => {
  const params = auditFilterParams('settings', {
    actor: '', action: '', from: '2026-12-14T08:30', to: '2026-12-14T09:00',
  }, { limit: 21 })
  assert.equal(params.from, new Date('2026-12-14T08:30').toISOString())
  assert.equal(params.to, new Date('2026-12-14T09:00').toISOString())
  // 不该把 operations 的键名带出去：服务端对未知参数只会静默忽略，筛不出来
  assert.equal('startTime' in params, false)
  assert.equal('endTime' in params, false)
})

test('settings paging slices a cursor prefix and detects a next page', () => {
  const events = Array.from({ length: 21 }, (_, i) => ({ id: String(21 - i) }))
  const first = pageAuditEvents(events, 1, 20)
  assert.equal(first.items.length, 20)
  assert.equal(first.items[0].id, '21')
  assert.equal(first.hasNext, true)

  // 最后一页：只剩 1 条，哨兵不存在 → 不能再往后翻
  const second = pageAuditEvents(events, 2, 20)
  assert.deepEqual(second.items.map(item => item.id), ['1'])
  assert.equal(second.hasNext, false)
})

test('settings paging tolerates a missing event list', () => {
  // 服务端没有 events 字段（部署未启用审计存储）时不能抛：界面该显示空态
  assert.deepEqual(pageAuditEvents(undefined, 1, 20), { items: [], hasNext: false })
  assert.deepEqual(pageAuditEvents(null, 3, 20), { items: [], hasNext: false })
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
