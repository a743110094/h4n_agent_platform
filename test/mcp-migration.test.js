import test from 'node:test'
import assert from 'node:assert/strict'
import { connectorData, validateConnector } from '../src/mcp/migration.js'
import { createMcpStore, McpVersionConflictError } from '../src/mcp/store.js'
import { createMcpTestStorage } from './helpers/mcp-storage.js'
import { migrate } from '../src/http/routes/migrations.js'

const url = 'https://example.org/mcp'
const data = { code: 'docs', name: '文档', headerNames: ['Authorization'], description: '搜索', exposure: 'deferred', timeoutSeconds: 12, toolExposure: { search: 'direct' } }
const entry = { data, target: 'copy', url }
const request = { username: 'alice', version: 0, entries: [entry] }

test('connector migration omits source authority and credentials; rollback preserves modified and unrelated rows', async () => {
  const storage = createMcpTestStorage([url, url + '2'])
  const store = createMcpStore({ storage })
  const source = { name: data.name, description: data.description, exposure: data.exposure, timeout: 12, toolExposure: data.toolExposure }
  const before = await store.put({ username: 'bob', version: 0, mcpServers: {
    docs: { ...source, enabled: true, headers: { Authorization: 'secret' }, url: url + '2' },
  } })
  assert.deepEqual(connectorData('docs', before.mcpServers.docs), data)
  const batch = { ...request, version: 1, entries: [entry, { ...entry, target: 'another' }] }
  await store.importConnectors({ ...batch, dryRun: true })
  assert.deepEqual(await store.get(), before)
  const { ids, undo } = await store.importConnectors(batch)
  const { mcpServers } = await store.get()
  assert.deepEqual(mcpServers.copy, { ...source, id: ids.copy, url, enabled: false, owner_id: 'alice', visibility: 'private' })
  await assert.rejects(store.importConnectors(batch), McpVersionConflictError)
  await assert.rejects(store.importConnectors({ ...batch, version: 2 }), /已存在/)
  await storage.client.mcpServer.update({ where: { id: ids.another }, data: { name: 'Edited' } })
  await assert.rejects(undo(), /another/)
  assert.deepEqual((await store.get()).mcpServers, { docs: before.mcpServers.docs, another: { ...mcpServers.another, name: 'Edited' } })
})

test('connector schema, target policy and batch conflicts fail before creation', async () => {
  for (const invalid of [{ url }, { enabled: true }, { headers: {} }, { code: 'constructor' }, { headerNames: ['Cookie'] }, { timeoutSeconds: 0 }, { toolExposure: { search: 'unknown' } }]) {
    assert.throws(() => validateConnector({ ...data, ...invalid }))
  }
  const storage = createMcpTestStorage([url, 'https://localhost/mcp'])
  const store = createMcpStore({ storage, config: { mcp: { maxServers: 1 } } })
  for (const entries of [[entry, entry], [entry, { ...entry, target: 'other' }], [{ ...entry, target: '__proto__' }], [{ ...entry, url: 'https://localhost/mcp' }], [{ ...entry, url: url + '2' }]]) {
    await assert.rejects(store.importConnectors({ ...request, entries }))
  }
  const errors = await store.importConnectors({ ...request, dryRun: true, entries: [entry, { ...entry, target: 'extra' }, { ...entry, target: 'bad', url: url + '2' }] })
  assert.equal(errors.has('copy'), false)
  assert.match(errors.get('extra'), /最多/)
  assert.match(errors.get('bad'), /白名单/)
  await store.importConnectors({ ...request, dryRun: true })
  await store.removeGrant(url)
  await assert.rejects(store.importConnectors(request), /白名单/)
  assert.deepEqual(await store.get(), { version: 0, mcpServers: {} })
  assert.deepEqual(storage.writes, [])
})

test('迁移预检定位后续连接器错误，复用时拒绝预检后变化的目录', async () => {
  const storage = createMcpTestStorage([url, url + '2'])
  const mcp = createMcpStore({ storage, config: { mcp: { enabled: true } } })
  const ctx = { mcp, admin: true, username: 'alice' }
  await mcp.put({ username: 'alice', version: 0, mcpServers: { first: { name: 'A', url }, second: { name: 'B', url: url + '2' } } })
  const bundle = await migrate('export', { roots: ['first', 'second'].map(id => ({ kind: 'connector', id })) }, ctx)
  const mappings = { r1: { action: 'create', target: 'copy', url }, r2: { action: 'create', target: 'other', url: url + '3' } }
  const { items } = await migrate('preview', { bundle, mappings }, ctx)
  assert.equal(items[0].error, undefined)
  assert.match(items[1].error, /白名单/)
  const { token } = await migrate('preview', { bundle }, ctx)
  await assert.rejects(migrate('import', { bundle, token }, { ...ctx, mcp: { ...mcp, revision: () => 2 } }), /已撤销/)
})
