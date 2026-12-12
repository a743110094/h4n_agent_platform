import test from 'node:test'
import assert from 'node:assert/strict'
import { createMcpStore, McpVersionConflictError } from '../src/mcp/store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const url = 'https://example.org/mcp'
const username = 'alice'
const config = { mcp: { enabled: true, allowedUrls: [url, url + '2'] } }
const request = { username, version: 0, mcpServers: { docs: { url, headers: { Authorization: 'Bearer secret' } } } }

test('identical concurrent creates have exactly one winner; masks are endpoint-bound', async () => {
  const storage = createMemoryStorage()
  const store = createMcpStore({ storage, config })
  await assert.rejects(store.put({ ...request, version: '0' }))
  const results = await Promise.allSettled([store.put(request), store.put(request)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const error = results.find(r => r.status === 'rejected').reason
  assert.ok(error instanceof McpVersionConflictError)
  assert.equal(error.currentVersion, 1)
  const masked = await store.get({ username })
  assert.equal(masked.mcpServers.docs.headers.Authorization, '***')
  await store.put({ username, ...masked })
  assert.equal((await store.loadForRun({ username })).docs.headers.Authorization, 'Bearer secret')
  masked.mcpServers.docs.url += '2'
  await store.put({ username, ...masked, version: 2 })
  assert.equal((await store.loadForRun({ username })).docs.headers, undefined)
})

test('revalidate persisted configs under current deployment policy', async () => {
  const storage = createMemoryStorage()
  const logger = { warn() {} }
  const store = createMcpStore({ storage, config, logger })
  await store.put(request)
  for (const mcp of [{ enabled: true }, { allowedUrls: [url] }]) {
    assert.deepEqual(await createMcpStore({ config: { mcp }, storage, logger }).loadForRun({ username }), {})
  }
  await storage.mapFor('mcp_servers', username).put('config', { mcpServers: { docs: { url, headers: { Authorization: '$TOKEN' } } } })
  assert.deepEqual(await store.loadForRun({ username }), {})
})
