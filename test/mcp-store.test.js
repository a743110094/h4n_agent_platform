import test from 'node:test'
import assert from 'node:assert/strict'
import { createMcpStore, McpVersionConflictError } from '../src/mcp/store.js'
import { createMcpTestStorage } from './helpers/mcp-storage.js'

const url = 'https://example.org/mcp', name = '文档工具'
const config = { mcp: { enabled: true, allowedUrls: [url, url + '2'] } }
const alice = { username: 'alice' }, bob = { username: 'bob' }
const editable = ({ owner_id, ...rest }) => rest
const setup = () => {
  const storage = createMcpTestStorage()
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
