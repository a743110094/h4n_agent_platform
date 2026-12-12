import test from 'node:test'
import assert from 'node:assert/strict'
import { createMcpStore, McpVersionConflictError } from '../src/mcp/store.js'
import { createMcpTestStorage } from './helpers/mcp-storage.js'

const url = 'https://example.org/mcp'
const config = { mcp: { enabled: true, allowedUrls: [url, url + '2'] } }
const request = { version: 0, mcpServers: { docs: { url, headers: { Authorization: 'secret' } }, extra: { url }, disabled: { url, enabled: false } } }

test('catalog CAS, selection, and masked updates are bound to identity and endpoint', async () => {
  const storage = createMcpTestStorage()
  const store = createMcpStore({ storage, config })
  const results = await Promise.allSettled([store.put(request), store.put(request)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.ok(results.find(r => r.status === 'rejected').reason instanceof McpVersionConflictError)
  const { mcpServers } = await store.get()
  const { docs, disabled } = mcpServers
  const ids = [docs.id, disabled.id, 'unknown']
  assert.equal(docs.headers.Authorization, '***')
  assert.deepEqual(await store.loadForRun({}), {})
  assert.deepEqual(Object.keys(await store.loadForRun({ ids })), ['docs'])
  assert.deepEqual(storage.reads.at(-1).where.id.in, ids.slice(0, 2))
  assert.deepEqual((await store.listAvailable()).map(s => s.name), ['docs', 'extra'])
  assert.equal(storage.reads.at(-1).select.headers, undefined)
  const restricted = createMcpStore({ storage, config: { mcp: { enabled: true, allowedUrls: [] } }, logger: { warn() {} } })
  assert.deepEqual(await restricted.listAvailable(), [])
  assert.deepEqual(await restricted.loadForRun({ ids }), {})
  await assert.rejects(store.put({ ...request, version: 1 }))
  await store.put({ version: 1, mcpServers: { renamed: docs } })
  assert.equal((await store.loadForRun({ ids })).renamed.headers.Authorization, 'secret')
  await store.put({ version: 2, mcpServers: { renamed: { ...docs, url: url + '2' } } })
  assert.equal((await store.loadForRun({ ids })).renamed.headers, undefined)
  await store.put({ version: 3, mcpServers: {} })
  await assert.rejects(store.put({ version: 4, mcpServers: { docs } }))
  const next = await store.put({ version: 4, mcpServers: { docs: { url, headers: docs.headers } } })
  assert.notEqual(next.mcpServers.docs.id, docs.id)
  assert.equal(next.mcpServers.docs.headers, undefined)
  assert.deepEqual(await store.loadForRun({ ids }), {})
})

test('name swaps preserve identity and leave unchanged rows untouched', async () => {
  const storage = createMcpTestStorage()
  const store = createMcpStore({ storage, config })
  const { version, mcpServers: { docs, extra, disabled } } = await store.put(request)
  storage.writes.length = 0
  const swapped = await store.put({ version, mcpServers: { docs: extra, extra: docs, disabled } })
  assert.deepEqual(storage.writes, [extra.id, docs.id])
  assert.equal((await store.loadForRun({ ids: [docs.id] })).extra.headers.Authorization, 'secret')
  storage.writes.length = 0
  await store.put(swapped)
  assert.deepEqual(storage.writes, [])
})
