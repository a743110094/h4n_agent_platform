import test from 'node:test'
import assert from 'node:assert/strict'
import { createConnectorTokenBroker } from '../src/mcp/token-exchange.js'
import { clearDiscoveryCache } from '../src/identity/oidc.js'
import { createSecretBox } from '../src/credentials/secret-box.js'

const issuer = 'https://kc.example/realms/main'
const tokenEndpoint = `${issuer}/protocol/openid-connect/token`
const exchangeGrant = 'urn:ietf:params:oauth:grant-type:token-exchange'
const silent = { warn() {} }

function config(overrides = {}) {
  return {
    llm: { configSecret: 'test-secret' },
    auth: { oidc: { enabled: true, issuer, clientId: 'agentpod', clientSecret: 's3cret', redirectUri: 'https://app.example/v1/auth/oidc/callback', scopes: 'openid profile email' } },
    mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', scope: 'connectors', servers: ['*'], allowLocalLogout: true } },
    ...overrides,
  }
}

function memoryStorage() {
  const maps = new Map()
  function mapFor(collection, owner) {
    const key = `${collection}\0${owner}`
    if (!maps.has(key)) maps.set(key, new Map())
    const rows = maps.get(key)
    return {
      async get(id) { return rows.get(id) },
      async put(id, value) { rows.set(id, structuredClone(value)) },
      async take(id) { const row = rows.get(id); rows.delete(id); return row },
    }
  }
  return {
    maps, mapFor, globalMap: collection => mapFor(collection, ''),
    async usernames(collection) {
      return [...maps.keys()].filter(key => key.startsWith(`${collection}\0`)).map(key => key.split('\0')[1]).filter(Boolean)
    },
  }
}

function stubKeycloak(t, reply) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: tokenEndpoint, jwks_uri: `${issuer}/keys`,
      })
    }
    if (String(url) === tokenEndpoint) {
      const body = Object.fromEntries(new URLSearchParams(init.body))
      calls.push(body)
      return reply(body)
    }
    throw new Error(`unexpected provider request: ${url}`)
  })
  return calls
}

test('令牌交换使用 RFC 8693 参数并缓存，过期后重换', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let clock = Date.now()
  let count = 0
  const calls = stubKeycloak(t, () => Response.json({
    access_token: `connector-${++count}`, token_type: 'Bearer', expires_in: 120,
  }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent, now: () => clock })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: clock + 300_000 })

  assert.equal(await broker.accessToken('alice'), 'connector-1')
  const [exchange] = calls
  assert.equal(exchange.grant_type, exchangeGrant)
  assert.equal(exchange.subject_token, 'user-access')
  assert.equal(exchange.subject_token_type, 'urn:ietf:params:oauth:token-type:access_token')
  assert.equal(exchange.requested_token_type, 'urn:ietf:params:oauth:token-type:access_token')
  assert.equal(exchange.audience, 'mcp-connectors')
  assert.equal(exchange.scope, 'connectors')
  assert.equal(exchange.client_id, 'agentpod')

  // 缓存命中：不再打 token 端点
  assert.equal(await broker.accessToken('alice'), 'connector-1')
  assert.equal(calls.length, 1)

  // 过了换取令牌的 TTL：重新换，但用户 access_token 仍有效，不触发 refresh
  clock += 200_000
  assert.equal(await broker.accessToken('alice'), 'connector-2')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].grant_type, exchangeGrant)
})

test('用户 access_token 过期时先用 refresh_token 静默续期，再交换', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let clock = Date.now()
  const calls = stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') {
      return Response.json({ access_token: 'user-access-2', refresh_token: 'refresh-2', expires_in: 300, refresh_expires_in: 3600, token_type: 'Bearer' })
    }
    return Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent, now: () => clock })
  await broker.saveUserTokens('alice', { accessToken: 'user-access-1', refreshToken: 'refresh-1', expiresAt: clock + 10_000 })

  assert.equal(await broker.accessToken('alice'), 'connector-token')
  assert.equal(calls[0].grant_type, 'refresh_token')
  assert.equal(calls[0].refresh_token, 'refresh-1')
  assert.equal(calls[1].grant_type, exchangeGrant)
  assert.equal(calls[1].subject_token, 'user-access-2')

  // 续期后的令牌写回加密存储，下次刷新用新的 refresh_token
  const sealed = storage.maps.get('oidc-tokens\0alice').get('token').sealed
  const saved = JSON.parse(createSecretBox({ passphrase: 'test-secret' }).open(sealed))
  assert.equal(saved.accessToken, 'user-access-2')
  assert.equal(saved.refreshToken, 'refresh-2')
  assert.ok(saved.refreshExpiresAt > Date.now())
})

test('无令牌/无 refresh_token 回落，invalidate 后重新交换，用户之间隔离', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let clock = Date.now()
  let count = 0
  const calls = stubKeycloak(t, () => Response.json({
    access_token: `connector-${++count}`, token_type: 'Bearer', expires_in: 120,
  }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent, now: () => clock })

  assert.equal(await broker.accessToken('nobody'), '')
  assert.equal(calls.length, 0)

  // 用户只有 access_token、没有 refresh_token：过期后无法续期 → 回落
  await broker.saveUserTokens('bob', { accessToken: 'old', expiresAt: clock + 1000 })
  assert.equal(await broker.accessToken('bob'), '')
  assert.equal(calls.length, 0)

  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: clock + 300_000 })
  assert.equal(await broker.accessToken('alice'), 'connector-1')
  assert.equal(await broker.accessToken('bob'), '')
  assert.equal(calls.length, 1)

  // 401 → invalidate → 重新交换
  broker.invalidate('alice')
  assert.equal(await broker.accessToken('alice'), 'connector-2')
  assert.equal(calls.length, 2)
})

test('开关关闭时不交换；交换失败抛错且不缓存坏结果', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let fail = true
  const calls = stubKeycloak(t, () => fail
    ? Response.json({ error: 'access_denied', error_description: 'Client not allowed to exchange' }, { status: 403 })
    : Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 }))

  const disabled = createConnectorTokenBroker({ config: config({ mcp: { enabled: true, tokenExchange: { enabled: false, audience: 'mcp-connectors' } } }), storage: memoryStorage(), logger: silent })
  assert.equal(await disabled.saveUserTokens('alice', { accessToken: 'user-access', expiresAt: Date.now() + 300_000 }), false)
  assert.equal(disabled.enabled(), false)
  assert.equal(await disabled.accessToken('alice'), '')
  assert.equal(calls.length, 0)

  const broker = createConnectorTokenBroker({ config: config(), storage: memoryStorage(), logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', expiresAt: Date.now() + 300_000 })
  await assert.rejects(broker.accessToken('alice'), error => error?.error === 'access_denied')
  assert.equal(calls.length, 1)
  fail = false
  broker.invalidate('alice')
  assert.equal(await broker.accessToken('alice'), 'connector-token')
  assert.equal(calls.length, 2)
})

test('IdP 临时失败有负缓存，短时间内的后续请求快速回落', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let clock = Date.now()
  const calls = stubKeycloak(t, () => Response.json({ error: 'temporarily_unavailable' }, { status: 503 }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent, now: () => clock })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: clock + 300_000 })

  await assert.rejects(broker.accessToken('alice'))
  assert.equal(calls.length, 1)
  // 负缓存窗口内不再打 IdP
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(calls.length, 1)
  clock += 31_000
  await assert.rejects(broker.accessToken('alice'))
  assert.equal(calls.length, 2)
})

test('连接器 allowlist：空=禁用，* 或具体 code 才注入', async () => {
  const none = createConnectorTokenBroker({ config: config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: [], allowLocalLogout: true } } }), storage: memoryStorage(), logger: silent })
  assert.equal(none.allows('docs'), false)
  assert.equal(await none.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh' }), false)

  const one = createConnectorTokenBroker({ config: config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['docs'], allowLocalLogout: true } } }), storage: memoryStorage(), logger: silent })
  assert.equal(one.allows('docs'), true)
  assert.equal(one.allows('other'), false)

  const all = createConnectorTokenBroker({ config: config(), storage: memoryStorage(), logger: silent })
  assert.equal(all.allows('any-server'), true)
})

test('密钥轮换后旧记录读不到但被隔离保留', async () => {
  const firstStorage = memoryStorage()
  const first = createConnectorTokenBroker({ config: config(), storage: firstStorage, logger: silent })
  assert.equal(await first.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() + 300_000 }), true)

  const rotated = createConnectorTokenBroker({
    config: config({ llm: { configSecret: 'rotated-secret' } }), storage: firstStorage, logger: silent,
  })
  assert.equal(await rotated.accessToken('alice'), '')
  assert.equal(firstStorage.maps.get('oidc-tokens\0alice').has('token'), true)
})

test('issuer/client 切换后旧记录隔离保留', async () => {
  const storage = memoryStorage()
  const first = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await first.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() + 300_000 })
  const moved = createConnectorTokenBroker({
    config: config({ auth: { oidc: { enabled: true, issuer: 'https://other.invalid/realms/main', clientId: 'agentpod', clientSecret: 's3cret', redirectUri: 'https://app.example/v1/auth/oidc/callback' } } }),
    storage, logger: silent,
  })
  assert.equal(await moved.accessToken('alice'), '')
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
})

test('prune 只删除确认已过期的记录，无法确认过期则保留告警', async () => {
  const storage = memoryStorage()
  const warnings = []
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: { warn: (...args) => warnings.push(args) } })
  const stale = Date.now() - 40 * 24 * 60 * 60 * 1000
  await broker.saveUserTokens('alice', {
    accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() + 86_400_000, updatedAt: stale,
  })
  await broker.saveUserTokens('bob', {
    accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() - 1000, updatedAt: stale,
  })
  assert.equal(await broker.pruneExpired(), 1)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
  assert.equal(storage.maps.get('oidc-tokens\0bob').has('token'), false)
  assert.ok(warnings.some(([message, meta]) => /保留无法确认过期/.test(message) && meta?.username === 'alice'))
})

test('generation 变化会清掉负缓存', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let missingAccessToken = true
  let exchanges = 0
  stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') {
      return missingAccessToken
        ? Response.json({ refresh_token: 'r2', expires_in: 300 })
        : Response.json({ access_token: 'user-access-2', refresh_token: 'r2', expires_in: 300, token_type: 'Bearer' })
    }
    exchanges += 1
    return Response.json({ access_token: `connector-${exchanges}`, token_type: 'Bearer', expires_in: 120 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() - 1000 })
  await assert.rejects(broker.accessToken('alice'))
  assert.equal(await broker.accessToken('alice'), '')

  missingAccessToken = false
  await broker.clearUserTokens('alice')
  await broker.saveUserTokens('alice', { accessToken: 'user-access-new', refreshToken: 'refresh-new', expiresAt: Date.now() + 300_000 })
  assert.equal(await broker.accessToken('alice'), 'connector-1')
})

test('config epoch 变化会清掉负缓存', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const calls = stubKeycloak(t, body => body.grant_type === 'refresh_token'
    ? Response.json({ refresh_token: 'r2', expires_in: 300 })
    : Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 }))
  const listeners = []
  const base = config()
  base.runtime = { configSnapshot: () => base, subscribe: fn => { listeners.push(fn); return () => {} } }
  const broker = createConnectorTokenBroker({ config: base, storage: memoryStorage(), logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() - 1000 })
  await assert.rejects(broker.accessToken('alice'))
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(calls.length, 1)

  listeners[0]()
  await assert.rejects(broker.accessToken('alice'))
  assert.equal(calls.length, 2)
})

test('可解密但 keyId 不匹配的记录在 logout/prune 中隔离保留', async () => {
  const storage = memoryStorage()
  const box = createSecretBox({ passphrase: 'test-secret' })
  const stale = Date.now() - 40 * 24 * 60 * 60 * 1000
  const sealed = box.seal(JSON.stringify({
    keyId: 'stale-key', issuer, clientId: 'agentpod',
    accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() - 1000, updatedAt: stale,
  }))
  await storage.mapFor('oidc-tokens', 'alice').put('token', { sealed })
  const warnings = []
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: { warn: (...args) => warnings.push(args) } })
  await assert.rejects(broker.clearUserTokens('alice'), /keyId/)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
  assert.equal(await broker.pruneExpired(), 0)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
  assert.ok(warnings.some(([message, meta]) => /keyId/.test(message) && meta?.username === 'alice'))
})

test('access-only 过期 logout 直接删除；未过期且无 endpoint 时保留并报错', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  stubKeycloak(t, () => Response.json({ access_token: 'unused', token_type: 'Bearer', expires_in: 120 }))
  const storage = memoryStorage()
  const strict = createConnectorTokenBroker({ config: config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: false } } }), storage, logger: silent })

  await strict.saveUserTokens('alice', { accessToken: 'expired-access', expiresAt: Date.now() - 1000 })
  await strict.clearUserTokens('alice')
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)

  await strict.saveUserTokens('alice', { accessToken: 'valid-access', expiresAt: Date.now() + 300_000 })
  await assert.rejects(strict.clearUserTokens('alice'), /revocation endpoint/)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)

  const localOnly = createConnectorTokenBroker({ config: config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: true } } }), storage, logger: silent })
  await localOnly.clearUserTokens('alice')
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})

test('prune 跳过 issuer/client 不匹配的记录', async () => {
  const storage = memoryStorage()
  const first = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  const stale = Date.now() - 40 * 24 * 60 * 60 * 1000
  await first.saveUserTokens('alice', {
    accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() - 1000, updatedAt: stale,
  })
  const warnings = []
  const moved = createConnectorTokenBroker({
    config: config({ auth: { oidc: { enabled: true, issuer: 'https://other.invalid/realms/main', clientId: 'agentpod', clientSecret: 's3cret', redirectUri: 'https://app.example/v1/auth/oidc/callback' } } }),
    storage, logger: { warn: (...args) => warnings.push(args) },
  })
  assert.equal(await moved.pruneExpired(), 0)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
  assert.ok(warnings.some(([message, meta]) => /issuer\/client/.test(message) && meta?.username === 'alice'))
})

test('near-expiry 不能被当成已确认过期：保留记录并报错，真正过期后才删除', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  stubKeycloak(t, () => Response.json({ access_token: 'unused', token_type: 'Bearer', expires_in: 120 }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: false } } }), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'about-to-expire', expiresAt: Date.now() + 5_000 })
  await assert.rejects(broker.clearUserTokens('alice'), /revocation endpoint/)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)

  await broker.saveUserTokens('alice', { accessToken: 'expired', expiresAt: Date.now() - 1000 })
  await broker.clearUserTokens('alice')
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})

test('prune 对 near-expiry 记录保留，只有严格过期才删除', async () => {
  const storage = memoryStorage()
  const warnings = []
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: { warn: (...args) => warnings.push(args) } })
  const stale = Date.now() - 40 * 24 * 60 * 60 * 1000
  await broker.saveUserTokens('alice', { accessToken: 'near', expiresAt: Date.now() + 5_000, updatedAt: stale })
  assert.equal(await broker.pruneExpired(), 0)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
  const serialized = JSON.stringify(warnings)
  assert.doesNotMatch(serialized, /gcm1:|accessToken|refreshToken|sealed/)
})

test('quarantine 告警不包含令牌或密文', async () => {
  const storage = memoryStorage()
  const box = createSecretBox({ passphrase: 'test-secret' })
  const sealed = box.seal(JSON.stringify({
    keyId: 'stale-key', issuer, clientId: 'agentpod',
    accessToken: 'secret-access', refreshToken: 'secret-refresh', expiresAt: Date.now() - 1000, updatedAt: Date.now() - 40 * 24 * 60 * 60 * 1000,
  }))
  await storage.mapFor('oidc-tokens', 'alice').put('token', { sealed })
  const warnings = []
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: { warn: (...args) => warnings.push(args) } })
  await assert.rejects(broker.clearUserTokens('alice'), /keyId/)
  await broker.pruneExpired()
  const serialized = JSON.stringify(warnings)
  assert.ok(serialized.includes('alice'))
  assert.doesNotMatch(serialized, /secret-access|secret-refresh|gcm1:|sealed/)
})

test('force refresh 成功：access 仍有效时也会真正 refresh 并用新 token 交换', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let exchangeCalls = 0
  let refreshCalls = 0
  stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') {
      refreshCalls += 1
      return Response.json({ access_token: 'user-access-2', refresh_token: 'refresh-2', expires_in: 300, token_type: 'Bearer' })
    }
    exchangeCalls += 1
    return exchangeCalls === 1
      ? Response.json({ error: 'invalid_grant', error_description: 'subject token revoked' }, { status: 400 })
      : Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', {
    accessToken: 'user-access-1', refreshToken: 'refresh-1', expiresAt: Date.now() + 300_000, refreshExpiresAt: Date.now() + 3_600_000,
  })
  assert.equal(await broker.accessToken('alice'), 'connector-token')
  assert.equal(refreshCalls, 1)
  assert.equal(exchangeCalls, 2)
})

test('callback 保存新 IdP token 后清掉旧 connector 缓存', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let count = 0
  const calls = stubKeycloak(t, () => Response.json({ access_token: `connector-${++count}`, token_type: 'Bearer', expires_in: 120 }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-1', refreshToken: 'refresh-1', expiresAt: Date.now() + 300_000 })
  assert.equal(await broker.accessToken('alice'), 'connector-1')
  assert.equal(await broker.accessToken('alice'), 'connector-1')
  assert.equal(calls.length, 1)

  await broker.saveUserTokens('alice', { accessToken: 'user-2', refreshToken: 'refresh-2', expiresAt: Date.now() + 300_000 })
  assert.equal(await broker.accessToken('alice'), 'connector-2')
  assert.equal(calls.length, 2)
})

test('refresh 过期但 access 仍有效时先用完 access，access 过期后清理', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let clock = Date.now()
  let refreshCalls = 0
  stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') { refreshCalls++; return Response.json({ error: 'invalid_grant' }, { status: 400 }) }
    return Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent, now: () => clock })
  await broker.saveUserTokens('alice', {
    accessToken: 'user-access', refreshToken: 'refresh', expiresAt: clock + 120_000, refreshExpiresAt: clock + 1,
  })
  assert.equal(await broker.accessToken('alice'), 'connector-token')
  assert.equal(refreshCalls, 0)
  clock += 200_000
  broker.invalidate('alice')
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(refreshCalls, 0)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})

test('logout 先撤销 IdP refresh token；无 revocation endpoint 且未允许 local-only 时保留记录并抛错', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let revocationAvailable = true
  const revoked = []
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    if (String(target) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: tokenEndpoint, jwks_uri: `${issuer}/keys`,
        ...(revocationAvailable ? { revocation_endpoint: `${issuer}/revoke` } : {}),
      })
    }
    if (String(target) === `${issuer}/revoke`) {
      revoked.push(Object.fromEntries(new URLSearchParams(init.body)))
      return new Response('', { status: 200 })
    }
    throw new Error(`unexpected provider request: ${target}`)
  })
  const strict = config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: false } } })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: strict, storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh-1', expiresAt: Date.now() + 300_000 })
  await broker.clearUserTokens('alice')
  assert.equal(revoked[0].token, 'refresh-1')
  assert.equal(revoked[0].token_type_hint, 'refresh_token')
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)

  revocationAvailable = false
  clearDiscoveryCache()
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh-2', expiresAt: Date.now() + 300_000 })
  await assert.rejects(broker.clearUserTokens('alice'), /revocation endpoint/)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
})

test('logout 遇到无法解密记录时保留记录并抛错', async () => {
  const storage = memoryStorage()
  const first = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await first.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() + 300_000 })
  const rotated = createConnectorTokenBroker({ config: config({ llm: { configSecret: 'rotated-secret' } }), storage, logger: silent })
  await assert.rejects(rotated.clearUserTokens('alice'), /无法解密/)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)
})

test('revocation 非 2xx 保留记录；MCP_TOKEN_ALLOW_LOCAL_LOGOUT 覆盖无 endpoint 场景', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let revocationAvailable = true
  t.mock.method(globalThis, 'fetch', async target => {
    if (String(target) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: tokenEndpoint, jwks_uri: `${issuer}/keys`,
        ...(revocationAvailable ? { revocation_endpoint: `${issuer}/revoke` } : {}),
      })
    }
    if (String(target) === `${issuer}/revoke`) return Response.json({ error: 'server_error' }, { status: 500 })
    throw new Error(`unexpected provider request: ${target}`)
  })
  const strict = config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: false } } })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: strict, storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() + 300_000 })
  await assert.rejects(broker.clearUserTokens('alice'))
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), true)

  revocationAvailable = false
  clearDiscoveryCache()
  const localOnly = createConnectorTokenBroker({
    config: config({ mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: true } } }),
    storage, logger: silent,
  })
  await localOnly.clearUserTokens('alice')
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})

test('force refresh 在 refresh 已过期时不会被有效 access 短路', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let clock = Date.now()
  let refreshCalls = 0
  stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') { refreshCalls++; return Response.json({ access_token: 'u2', refresh_token: 'r2', expires_in: 300 }) }
    return Response.json({ error: 'invalid_grant', error_description: 'subject token revoked' }, { status: 400 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent, now: () => clock })
  await broker.saveUserTokens('alice', {
    accessToken: 'user-access', refreshToken: 'refresh', expiresAt: clock + 300_000, refreshExpiresAt: clock - 1000,
  })
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(refreshCalls, 0)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})

test('refresh 200 但缺 access_token 会进入负缓存', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const calls = stubKeycloak(t, body => body.grant_type === 'refresh_token'
    ? Response.json({ refresh_token: 'r2', expires_in: 300 })
    : Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() - 1000 })
  // openid-client 会先拒绝缺少 access_token 的 200 响应；broker 只需兜住并进入负缓存
  await assert.rejects(broker.accessToken('alice'))
  assert.equal(calls.length, 1)
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(calls.length, 1)
})

test('负缓存后重新登录保存新 token 会立即可用', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let missingAccessToken = true
  let exchanges = 0
  stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') {
      return missingAccessToken
        ? Response.json({ refresh_token: 'r2', expires_in: 300 })
        : Response.json({ access_token: 'user-access-2', refresh_token: 'r2', expires_in: 300, token_type: 'Bearer' })
    }
    exchanges += 1
    return Response.json({ access_token: `connector-${exchanges}`, token_type: 'Bearer', expires_in: 120 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() - 1000 })
  await assert.rejects(broker.accessToken('alice'))
  assert.equal(await broker.accessToken('alice'), '')

  // 重新登录（callback 保存新 token）应清掉 negative，不能等 30s
  missingAccessToken = false
  await broker.saveUserTokens('alice', { accessToken: 'user-access-new', refreshToken: 'refresh-new', expiresAt: Date.now() + 300_000 })
  assert.equal(await broker.accessToken('alice'), 'connector-1')
})

test('账号清理（generation 变化）后在途 refresh 结果不会写回', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let releaseRefresh
  const refreshGate = new Promise(resolve => { releaseRefresh = resolve })
  let tokenCalls = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: tokenEndpoint, jwks_uri: `${issuer}/keys` })
    }
    if (String(url) === tokenEndpoint) {
      const body = Object.fromEntries(new URLSearchParams(init.body))
      if (body.grant_type === 'refresh_token') {
        await refreshGate
        return Response.json({ access_token: 'user-access-2', refresh_token: 'refresh-2', expires_in: 300, token_type: 'Bearer' })
      }
      tokenCalls++
      return Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 })
    }
    throw new Error(`unexpected provider request: ${url}`)
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() - 1000 })

  const pending = broker.accessToken('alice')
  await broker.clearUserTokens('alice')
  releaseRefresh()
  assert.equal(await pending, '')
  assert.equal(tokenCalls, 0)
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
})

test('没有加密密钥时 fail closed：不保存、不交换', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const calls = stubKeycloak(t, () => Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 }))
  const storage = memoryStorage()
  const warnings = []
  const broker = createConnectorTokenBroker({
    config: config({ llm: { configSecret: '' } }), storage,
    logger: { warn: (...args) => warnings.push(args) },
  })
  assert.equal(broker.enabled(), false)
  assert.equal(await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() + 300_000 }), false)
  assert.equal(storage.maps.has('oidc-tokens\0alice'), false)
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(calls.length, 0)
  assert.ok(warnings.some(([message]) => /LLM_CONFIG_SECRET/.test(message)))
})

test('同一用户并发未命中只交换一次（single-flight）', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let count = 0
  const calls = stubKeycloak(t, () => Response.json({ access_token: `connector-${++count}`, token_type: 'Bearer', expires_in: 120 }))
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'refresh', expiresAt: Date.now() + 300_000 })

  const [first, second] = await Promise.all([broker.accessToken('alice'), broker.accessToken('alice')])
  assert.equal(first, 'connector-1')
  assert.equal(second, 'connector-1')
  assert.equal(calls.length, 1)
})

test('refresh_token 被撤销（invalid_grant）时清理记录并回落', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  let refreshCalls = 0
  const calls = stubKeycloak(t, body => {
    if (body.grant_type === 'refresh_token') {
      refreshCalls++
      return Response.json({ error: 'invalid_grant', error_description: 'Token is not active' }, { status: 400 })
    }
    return Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 })
  })
  const storage = memoryStorage()
  const broker = createConnectorTokenBroker({ config: config(), storage, logger: silent })
  await broker.saveUserTokens('alice', { accessToken: 'user-access', refreshToken: 'stale-refresh', expiresAt: Date.now() - 1000 })

  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(refreshCalls, 1)
  assert.equal(calls.length, 1)
  // 终态记录已删除，后续请求不再打 IdP
  assert.equal(storage.maps.get('oidc-tokens\0alice').has('token'), false)
  assert.equal(await broker.accessToken('alice'), '')
  assert.equal(refreshCalls, 1)
})
