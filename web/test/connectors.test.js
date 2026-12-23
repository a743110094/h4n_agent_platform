import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../src/lib/api.js'
import { parsePath, pathFor } from '../src/lib/route.js'

test('connector administration uses authenticated, runtime-independent endpoints', async t => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => k === 'ap.authToken' ? 'test-token' : null } })
  t.after(() => { delete globalThis.localStorage })
  const calls = [], url = 'https://example.org/mcp'
  const doc = { version: 7, mcpServers: { existing: { id: 'existing-id', headers: { Authorization: '***' } } } }
  t.mock.method(globalThis, 'fetch', async (path, { method, body, credentials, headers }) => {
    assert.equal(credentials, 'include')
    assert.equal(headers.Authorization, 'Bearer test-token')
    calls.push([path, method, body && JSON.parse(body)])
    return new globalThis.Response(JSON.stringify(path.endsWith('/connectors') ? doc : method === 'GET' ? { urls: [url] } : { ok: true }), { headers: { 'content-type': 'application/json' } })
  })
  await api.putMcp(await api.getMcp())
  assert.deepEqual(await api.getConnectorGrants(), { urls: [url] })
  await api.addConnectorGrant(url)
  await api.removeConnectorGrant(url)
  const grants = '/v1/admin/connector-allowed-urls'
  assert.deepEqual(calls, [['/v1/admin/connectors', 'GET', undefined], ['/v1/admin/connectors', 'PUT', doc], [grants, 'GET', undefined], [grants, 'POST', { url }], [grants, 'DELETE', { url }]])
  assert.deepEqual(parsePath('/admin/mcp'), { name: 'admin', tab: 'connectors' })
  assert.deepEqual(parsePath('/admin/connectors'), { name: 'admin', tab: 'connectors' })
  assert.deepEqual(parsePath('/connectors'), { name: 'connectors' })
  assert.equal(pathFor({ view: 'admin', adminTab: 'connectors' }), '/admin/connectors')
})
