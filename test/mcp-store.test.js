import test from 'node:test'
import assert from 'node:assert/strict'
import { createMcpStore, McpVersionConflictError } from '../src/mcp/store.js'
import { createMcpTestStorage } from './helpers/mcp-storage.js'

const url = 'https://example.org/mcp', name = '文档工具'
const config = { mcp: { enabled: true } }
const alice = { username: 'alice' }, bob = { username: 'bob' }
const editable = ({ owner_id, ...rest }) => rest
const setup = () => {
  const storage = createMcpTestStorage([url, url + '2'])
  return { storage, store: createMcpStore({ config, storage }) }
}

test('catalog CAS, private access, safe projections and endpoint-bound masks', async () => {
  const { storage, store } = setup()
  const request = { ...alice, version: 0, mcpServers: { docs: { name, url, headers: { Authorization: 'secret' } }, extra: { name, url, visibility: 'public' }, disabled: { name, url, enabled: false } } }
  const results = await Promise.allSettled([store.put(request), store.put(request)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.ok(results.find(r => r.status === 'rejected').reason instanceof McpVersionConflictError)
  const { mcpServers: { docs, extra, disabled } } = await store.get()
  assert.equal(docs.owner_id, 'alice')
  assert.equal(docs.visibility, 'private')
  assert.equal(docs.headers.Authorization, '***')
  const ids = [docs.id, disabled.id, 'unknown']
  assert.deepEqual(await store.loadForRun({ ...bob, ids }), {})
  assert.deepEqual(await store.loadForRun({ ...alice, ids }), { docs: { url, headers: { Authorization: 'secret' } } })
  assert.deepEqual(storage.reads.at(-1).where.id.in, ids.slice(0, 2))
  assert.deepEqual(await store.listAvailable(bob), [{ code: 'extra', name, id: extra.id, visibility: 'public', description: '' }])
  assert.equal(storage.reads.at(-1).select.headers, undefined)
  const entries = { docs: editable(docs), extra: editable(extra), disabled: editable(disabled) }
  await assert.rejects(store.put({ ...bob, version: 1, mcpServers: { ...entries, docs: { ...entries.docs, visibility: 'public' } } }))
  storage.writes.length = 0
  await store.put({ ...bob, version: 1, mcpServers: entries })
  assert.deepEqual(storage.writes, [])
  await store.put({ ...alice, version: 2, mcpServers: { renamed: entries.docs } })
  assert.equal((await store.loadForRun({ ...alice, ids })).renamed.headers.Authorization, 'secret')
  await store.put({ ...alice, version: 3, mcpServers: { renamed: { ...entries.docs, url: url + '2', visibility: 'public' } } })
  assert.deepEqual(await store.loadForRun({ ...bob, ids }), { renamed: { url: url + '2' } })
})

test('SQL grants are re-read for each selection and write', async () => {
  const grants = [url]
  const store = createMcpStore({ config, storage: createMcpTestStorage(grants), logger: {} })
  const request = { ...alice, version: 0, mcpServers: { docs: { name, url } } }
  const { mcpServers: { docs } } = await store.put(request)
  const selection = { ...alice, ids: [docs.id] }
  assert.equal((await store.loadForRun(selection)).docs.url, url)
  grants.pop()
  assert.deepEqual(await store.loadForRun(selection), {})
  assert.deepEqual(await store.listAvailable(alice), [])
  await assert.rejects(store.put({ ...request, version: 1, mcpServers: { docs: { ...editable(docs), description: 'changed' } } }), /白名单/)
  assert.equal((await store.get()).version, 1)
})

test('an unchanged legacy localhost server does not block an unrelated authorized edit', async () => {
  const { storage, store } = setup()
  const { mcpServers: { weather, credit } } = await store.put({ ...alice, version: 0, mcpServers: {
    weather: { name: 'Weather', url }, credit: { name: 'Credit', url, headers: { Authorization: 'secret' } },
  } })
  await storage.client.mcpServer.update({ where: { id: credit.id }, data: { url: 'https://localhost/mcp' } })
  const unchanged = editable((await store.get()).mcpServers.credit)
  const update = { weather: { ...editable(weather), description: 'updated' }, credit: unchanged }
  storage.writes.length = 0
  await store.put({ ...alice, version: 1, mcpServers: update })
  assert.deepEqual(storage.writes, [weather.id])
  assert.deepEqual(await store.loadForRun({ ...alice, ids: [credit.id] }), {})
  await assert.rejects(store.put({ ...alice, version: 2, mcpServers: { ...update, credit: { ...unchanged, name: 'Changed' } } }), /credit.*localhost/)
})

test('identity, ownership claims and code validation fail closed', async () => {
  const { store, storage } = setup()
  await assert.rejects(store.listAvailable())
  await assert.rejects(store.loadForRun({ ids: [] }))
  await assert.rejects(store.put({ version: 0, mcpServers: {} }))
  const put = (version, code, fields) => store.put({ ...alice, version, mcpServers: { [code]: { name, url, ...fields } } })
  for (const code of ['汉字', ' docs', '__proto__', 'prototype', 'constructor']) await assert.rejects(put(0, code, {}))
  for (const fields of [{ ownerId: 'alice' }, { owner_id: null }, { claimOwnership: true }, { visibility: 'other' }]) await assert.rejects(put(0, 'docs', fields))
  const { mcpServers: { docs } } = await put(0, 'docs', { visibility: 'public' })
  await storage.client.mcpServer.update({ where: { id: docs.id }, data: { ownerId: null } })
  const change = { id: docs.id, visibility: 'private' }
  await assert.rejects(put(1, 'docs', change))
  const claimed = await put(1, 'docs', { ...change, claimOwnership: true })
  assert.equal(claimed.mcpServers.docs.owner_id, alice.username)
  await assert.rejects(put(2, 'docs', { ...change, claimOwnership: true }))
})
