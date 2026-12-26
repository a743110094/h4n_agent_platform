import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMcpOAuthStore } from '../src/mcp/oauth-store.js'
import { createServer } from '../src/http/server.js'
import { createConnectorTokenBroker } from '../src/mcp/token-exchange.js'
import { clearDiscoveryCache } from '../src/identity/oidc.js'

const endpoint = 'https://docs.example.com/mcp'

function memoryStorage() {
  const maps = new Map()
  function mapFor(collection, owner) {
    const key = `${collection}\0${owner}`
    if (!maps.has(key)) maps.set(key, new Map())
    const rows = maps.get(key)
    return {
      async get(id) { return rows.get(id) },
      async put(id, value) { rows.set(id, structuredClone(value)) },
      async take(id) { const value = rows.get(id); rows.delete(id); return value },
    }
  }
  return { maps, mapFor, globalMap: collection => mapFor(collection, '') }
}

test('MCP OAuth state is encrypted and isolated per user and server', async () => {
  const storage = memoryStorage()
  const config = {
    llm: { configSecret: 'test-secret' },
    mcp: { oauthCallbackUrl: 'https://example.test/custom/callback', oauthClientId: 'client', oauthClientName: 'AgentPod' },
  }
  const oauth = createMcpOAuthStore({ storage, config })
  const state = { serverUrl: endpoint, tokens: { access_token: 'secret-access-token', token_type: 'Bearer' } }
  await oauth.forUser('alice', 'docs').save(state)
  assert.deepEqual(await oauth.forUser('alice', 'docs').load(), state)
  assert.equal(await oauth.forUser('bob', 'docs').load(), undefined)
  assert.equal(await oauth.forUser('alice', 'credit').load(), undefined)
  const record = storage.maps.get('mcp-oauth\x00alice').get('docs')
  assert.match(record.sealed, /^gcm1:/)
  assert.ok(!record.sealed.includes('secret-access-token'))
  assert.throws(() => oauth.forUser(' alice', 'docs'), /Authenticated username/)
  assert.throws(() => oauth.forUser('alice', 'bad id'), /Invalid MCP OAuth server id/)
  await assert.rejects(oauth.forUser('alice', 'docs').save({ serverUrl: endpoint, big: 'x'.repeat(65 * 1024) }), /Invalid MCP OAuth state/)
  const other = createMcpOAuthStore({ storage, config: { ...config, llm: { configSecret: 'other-secret' } } })
  await assert.rejects(other.forUser('alice', 'docs').load(), /cannot be decrypted/)
})

test('MCP OAuth authorize checks catalog access and callback uses the configured path', async t => {
  const config = {
    auth: { mode: 'dev' },
    mcp: { enabled: true, oauthCallbackUrl: 'https://example.test/custom/callback' },
    limits: { bodyLimitBytes: 65536 },
    bridge: {},
  }
  const calls = []
  const mcp = {
    enabled: true,
    tokenBroker: {
      fail: false, cleared: [],
      async clearUserTokens(username) {
        if (this.fail) throw new Error('revocation unavailable')
        this.cleared.push(username)
      },
    },
    async loadForRun({ ids }) { return ids[0] === 'allowed' ? { docs: { url: endpoint } } : {} },
    oauth: {
      callbackUrl: config.mcp.oauthCallbackUrl,
      challenges: new Map(),
      async begin(input) { calls.push(['begin', input]); return { kind: 'redirect', authorizationUrl: 'https://auth.example/authorize' } },
      async complete(input) { calls.push(['complete', input]) },
    },
  }
  const logger = { child() { return this }, info() {}, error() {}, warn() {}, debug() {} }
  const app = createServer({
    config, mcp, logger,
    users: { get: async () => ({ role: 'user' }) },
    runService: { snapshot: () => ({ activeRuns: 0 }) },
    identity: { resolve: async req => ({ username: req.headers['x-username'] || 'alice' }) },
  })
  await app.listen(0)
  t.after(() => app.close({ timeoutMs: 500 }))
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const authorize = body => fetch(`${origin}/v1/mcp/oauth/authorize`, {
    method: 'POST', headers: { 'x-username': 'alice', 'content-type': 'application/json' }, body: JSON.stringify(body),
  })

  let res = await authorize({ server: 'missing' })
  assert.equal(res.status, 404)
  res = await authorize({ server: 'allowed' })
  assert.equal(res.status, 200)
  const authorized = await res.json()
  assert.equal(authorized.kind, 'redirect')
  assert.equal(authorized.authorizationUrl, 'https://auth.example/authorize')
  assert.deepEqual(calls[0], ['begin', { username: 'alice', server: 'docs', serverUrl: endpoint }])

  res = await fetch(`${origin}/custom/callback?code=code123&state=state1234567890123456`, { redirect: 'manual' })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), '/connectors?mcp_oauth=success')
  assert.deepEqual(calls[1], ['complete', {
    transaction: 'state1234567890123456',
    response: { code: 'code123', state: 'state1234567890123456', iss: undefined },
  }])

  res = await fetch(`${origin}/custom/callback?error=access_denied&state=state1234567890123456`, { redirect: 'manual' })
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), '/connectors?mcp_oauth=error')

  res = await fetch(`${origin}/v1/auth/logout`, { method: 'POST', headers: { 'x-username': 'alice' } })
  assert.equal(res.status, 200)
  assert.deepEqual(mcp.tokenBroker.cleared, ['alice'])
  mcp.tokenBroker.fail = true
  res = await fetch(`${origin}/v1/auth/logout`, { method: 'POST', headers: { 'x-username': 'alice' } })
  assert.equal(res.status, 502)
})

test('HTTP logout returns 502 and keeps the record when revocation is impossible, 200 when expired', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const issuer = 'https://kc.logout.invalid/realms/main'
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    if (String(target).startsWith('http://127.0.0.1:')) return realFetch(target, init)
    if (String(target) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` })
    }
    throw new Error(`unexpected provider request: ${target}`)
  })
  const storage = memoryStorage()
  const brokerConfig = {
    llm: { configSecret: 'logout-test-secret' },
    auth: { mode: 'dev', oidc: { enabled: true, issuer, clientId: 'agentpod', clientSecret: 'secret', redirectUri: 'https://app.invalid/v1/auth/oidc/callback' } },
    mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: false } },
  }
  const broker = createConnectorTokenBroker({ config: brokerConfig, storage, logger: { info() {}, warn() {}, error() {} } })
  const mcp = {
    enabled: true,
    tokenBroker: broker,
    oauth: { callbackUrl: 'https://example.test/custom/callback', challenges: new Map(), async begin() {}, async complete() {} },
    async loadForRun() { return {} },
  }
  const config = { ...brokerConfig, limits: { bodyLimitBytes: 65536 }, bridge: {} }
  const logger = { child() { return this }, info() {}, error() {}, warn() {}, debug() {} }
  const app = createServer({
    config, mcp, logger,
    users: { get: async () => ({ role: 'user' }) },
    runService: { snapshot: () => ({ activeRuns: 0 }) },
    identity: { resolve: async req => ({ username: req.headers['x-username'] || 'alice' }) },
  })
  await app.listen(0)
  t.after(() => app.close({ timeoutMs: 500 }))
  const origin = `http://127.0.0.1:${app.server.address().port}`
  const logout = () => fetch(`${origin}/v1/auth/logout`, { method: 'POST', headers: { 'x-username': 'alice' } })

  await broker.saveUserTokens('alice', { accessToken: 'valid', expiresAt: Date.now() + 300_000 })
  let res = await logout()
  assert.equal(res.status, 502)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)

  await broker.saveUserTokens('alice', { accessToken: 'expired', expiresAt: Date.now() - 1000 })
  res = await logout()
  assert.equal(res.status, 200)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})
