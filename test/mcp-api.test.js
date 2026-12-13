import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../src/http/server.js'
import { createMcpStore } from '../src/mcp/store.js'
import { createMcpTestStorage } from './helpers/mcp-storage.js'

const endpoint = 'https://docs.example.com/mcp'
async function setup(t, enabled = true, allowedUrls = [endpoint]) {
  const config = { auth: { mode: 'dev' }, mcp: { enabled, allowedUrls }, limits: { bodyLimitBytes: 65536 }, bridge: {} }
  const storage = createMcpTestStorage()
  const mcp = createMcpStore({ config, storage })
  const logger = { child() { return this }, info() {}, error() {}, warn() {}, debug() {} }
  const app = createServer({ config, mcp, users: { get: async name => ({ role: name === 'alice' ? 'admin' : 'user' }) }, logger, runService: { snapshot: () => ({ activeRuns: 0 }) }, identity: { resolve: async req => ({ username: req.headers['x-username'] }) } })
  await app.listen(0)
  t.after(() => app.close({ timeoutMs: 500 }))
  return { storage, mcp, async call(body, username = 'alice', path = '/v1/admin/mcp') {
    const res = await fetch(`http://127.0.0.1:${app.server.address().port}${path}`, {
      method: body ? 'PUT' : 'GET', headers: { 'x-username': username, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: res.status, doc: await res.json() }
  } }
}
test('admin-only writes, public metadata, masked round trip and stale writes', async t => {
  const { call, mcp } = await setup(t)
  const first = await call()
  assert.equal(first.doc.version, 0)
  assert.deepEqual(first.doc.mcpServers, {})
  const entry = { name: 'Docs', url: endpoint, headers: { Authorization: 'secret' } }
  const { doc, status } = await call({ username: 'bob', version: 0, mcpServers: { docs: entry } })
  assert.equal(status, 200)
  assert.equal(doc.mcpServers.docs.headers.Authorization, '***')
  assert.equal((await call(undefined, 'bob')).status, 403)
  assert.equal((await call(doc, 'bob')).status, 403)
  const { id, owner_id, ...fields } = doc.mcpServers.docs
  assert.equal(owner_id, 'alice')
  const summary = { id, name: 'Docs', code: 'docs', description: '', visibility: 'private' }
  const catalog = async username => (await call(undefined, username, '/v1/mcp/catalog')).doc.servers
  assert.deepEqual(await catalog('alice'), [summary])
  assert.deepEqual(await catalog('bob'), [])
  assert.equal((await call(doc, 'bob', '/v1/mcp/catalog')).status, 404)
  assert.equal((await call(undefined, 'bob', '/v1/mcp')).status, 404)
  assert.deepEqual((await call()).doc.mcpServers, doc.mcpServers)
  const update = { version: 1, mcpServers: { docs: { ...fields, id, visibility: 'public' } } }
  assert.equal((await call(update)).doc.version, 2)
  assert.deepEqual(await catalog('bob'), [{ ...summary, visibility: 'public' }])
  const selection = { username: 'bob', ids: [id] }
  assert.equal((await mcp.loadForRun(selection)).docs.headers.Authorization, 'secret')
  const conflict = await call(update)
  assert.equal(conflict.status, 409)
  assert.equal(conflict.doc.details.version, 2)
  for (const body of [{ version: 2 }, { mcpServers: {} }, { version: 2, mcpServers: { docs: { name: 'Docs', url: endpoint + '/other' } } }, { version: 2, mcpServers: { docs: { ...entry, command: 'node' } } }]) {
    assert.equal((await call(body)).status, 400)
  }
  assert.equal((await call({ version: 2, mcpServers: { docs: { ...fields, id, owner_id: 'bob' } } })).status, 400)
  assert.equal((await call({ version: 2, mcpServers: { docs: { ...fields, id, visibility: 'private' } } })).doc.version, 3)
  assert.deepEqual(await mcp.loadForRun(selection), {})
})
test('making a migrated unowned server private requires an explicit claim', async t => {
  const { call, storage } = await setup(t)
  const id = '76c17979-31d9-4aae-8419-521ec054eb35'
  await storage.client.mcpServer.create({ data: { id, code: 'docs', name: 'Docs', url: endpoint, visibility: 'public', ownerId: null } })
  const entry = { id, name: 'Docs', url: endpoint, visibility: 'private' }
  assert.equal((await call({ version: 0, mcpServers: { docs: entry } })).status, 400)
  const claimed = await call({ username: 'bob', version: 0, mcpServers: { docs: { ...entry, claimOwnership: true } } })
  assert.equal(claimed.status, 200)
  assert.equal(claimed.doc.mcpServers.docs.owner_id, 'alice')
})
test('disabled routes return 404', async t => {
  const { call } = await setup(t, false)
  assert.equal((await call()).status, 404)
  assert.equal((await call({ version: 0, mcpServers: {} })).status, 404)
})
test('empty allowlist denies all endpoints', async t => {
  const { call } = await setup(t, true, [])
  assert.equal((await call({ version: 0, mcpServers: { docs: { name: 'Docs', url: endpoint } } })).status, 400)
})
