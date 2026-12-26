import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../src/http/server.js'
import { createMcpStore } from '../src/mcp/store.js'
import { createMcpTestStorage } from './helpers/mcp-storage.js'

const endpoint = 'https://docs.example.com/mcp'
async function setup(t, enabled = true, allowedUrls = [endpoint]) {
  const config = { auth: { mode: 'dev' }, mcp: { enabled }, limits: { bodyLimitBytes: 65536 }, bridge: {} }
  const storage = createMcpTestStorage(allowedUrls)
  const mcp = createMcpStore({ config, storage })
  const logger = { child() { return this }, info() {}, error() {}, warn() {}, debug() {} }
  const profiles = {
    alice: { username: 'alice', nickname: '爱丽丝', email: 'alice@example.com', role: 'admin' },
    bob: { username: 'bob', fullName: '鲍勃', phone: '+8613800138000', role: 'user' },
  }
  const users = {
    get: async name => profiles[name] || null,
    getMany: async names => names.map(name => profiles[name]).filter(Boolean),
  }
  const app = createServer({ config, mcp, users, logger, runService: { snapshot: () => ({ activeRuns: 0 }) }, identity: { resolve: async req => ({ username: req.headers['x-username'] }) } })
  await app.listen(0)
  t.after(() => app.close({ timeoutMs: 500 }))
  return { storage, mcp, async call(body, username = 'alice', path = '/v1/admin/mcp', method = body ? 'PUT' : 'GET') {
    const res = await fetch(`http://127.0.0.1:${app.server.address().port}${path}`, {
      method, headers: { 'x-username': username, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    return { status: res.status, doc: await res.json() }
  } }
}
test('only admins can grant exact endpoints and revoke them without deleting the server', async t => {
  const { call, mcp } = await setup(t, true, [])
  const grants = (method, url, who = 'alice') => call(url === undefined ? undefined : { url }, who, '/v1/admin/connector-allowed-urls', method)
  for (const method of ['GET', 'POST', 'DELETE']) assert.equal((await grants(method, method === 'GET' ? undefined : endpoint, 'bob')).status, 403)
  assert.equal((await grants('POST', 'http://localhost')).status, 400)
  for (let i = 0; i < 2; i++) assert.equal((await grants('POST', endpoint)).status, 200)
  assert.deepEqual((await grants('GET')).doc.urls, [endpoint])
  const { doc } = await call({ version: 0, mcpServers: { docs: { name: 'Docs', url: endpoint } } })
  const selection = { username: 'alice', ids: [doc.mcpServers.docs.id] }
  assert.ok((await mcp.loadForRun(selection)).docs)
  assert.equal((await grants('DELETE', endpoint)).status, 200)
  assert.deepEqual((await grants('GET')).doc.urls, [])
  assert.deepEqual(await mcp.loadForRun(selection), {})
  assert.equal((await call()).doc.mcpServers.docs.id, selection.ids[0])
})

test('admin-only writes, public metadata, masked round trip and stale writes', async t => {
  const { call, mcp } = await setup(t)
  const first = await call()
  assert.equal(first.doc.version, 0)
  assert.deepEqual(first.doc.mcpServers, {})
  const entry = { name: 'Docs', url: endpoint, headers: { Authorization: 'secret' } }
  const { doc, status } = await call({ username: 'bob', version: 0, mcpServers: { docs: entry } })
  assert.equal(status, 200)
  assert.equal(doc.mcpServers.docs.headers.Authorization, '***')
  assert.deepEqual(doc.mcpServers.docs.ownerIdentity, {
    id: 'alice',
    displayName: '爱丽丝',
    avatarUrl: '',
  })
  assert.equal(JSON.stringify(doc).includes('alice@example.com'), false)
  assert.equal((await call(undefined, 'bob')).status, 403)
  assert.equal((await call(doc, 'bob')).status, 403)
  const { id, owner_id, ownerIdentity, ...fields } = doc.mcpServers.docs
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
test('administrators can maintain connectors offline without enabling discovery or runs', async t => {
  const { call, mcp } = await setup(t, false)
  const path = '/v1/admin/connectors'
  assert.equal((await call(undefined, 'bob', path)).status, 403)
  const { doc } = await call({ version: 0, mcpServers: { docs: { name: 'Docs', url: endpoint } } }, 'alice', path)
  assert.equal((await call(undefined, 'alice', path)).doc.mcpServers.docs.id, doc.mcpServers.docs.id)
  assert.deepEqual(await mcp.loadForRun({ username: 'alice', ids: [doc.mcpServers.docs.id] }), {})
  assert.equal((await call(undefined, 'alice', '/v1/mcp/catalog')).status, 404)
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
