import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuditStore } from '../src/audit/store.js'

test('audit store appends metadata and returns decimal ids', async () => {
  const created = []
  const client = { auditEvent: {
    create: async ({ data }) => { created.push(data); return { ...data, id: 12n } },
    findMany: async () => [{ id: 12n, action: 'auth.login' }],
  } }
  const audit = createAuditStore({ client })
  await audit.append({ actor: 'alice', action: 'auth.login', ipAddress: '127.0.0.1' })
  assert.equal(created[0].actor, 'alice')
  assert.equal(created[0].result, 'success')
  assert.deepEqual(await audit.page({}), [{ id: '12', action: 'auth.login' }])
})
