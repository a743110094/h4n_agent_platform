import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createStorage } from '../src/persistence/storage.js'
import { createConnectorTokenBroker } from '../src/mcp/token-exchange.js'
import { clearDiscoveryCache } from '../src/identity/oidc.js'
import { createSecretBox } from '../src/credentials/secret-box.js'

// MCP_PG_INTEGRATION=1 node --test test/mcp-token-exchange.postgres.integration.test.js
// Never accept an external database URL: the test always provisions its own container.
test('token exchange CAS keeps the rotated refresh token across two connections', { skip: process.env.MCP_PG_INTEGRATION !== '1' }, async t => {
  const name = `mcp-token-${randomUUID()}`
  const password = randomUUID()
  const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  docker(['run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:16'])
  t.after(() => docker(['rm', '-f', '-v', name]))
  const sql = (db, input) => docker(['exec', '-i', name, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], input)
  for (let i = 0; ; i++) {
    try { docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); break } catch (error) {
      if (i >= 60) throw error
      await delay(500)
    }
  }
  sql('postgres', readFileSync(new URL('../prisma/migrations/20261212122147_init/migration.sql', import.meta.url), 'utf8'))
  const port = docker(['port', name, '5432/tcp']).split(':').pop()
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const silent = { info() {}, warn() {}, error() {} }
  const storageA = await createStorage({ config: { database: { url } }, logger: silent })
  const storageB = await createStorage({ config: { database: { url } }, logger: silent })
  t.after(async () => { await storageA.client.$disconnect(); await storageB.client.$disconnect() })

  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const issuer = 'https://kc.integration.invalid/realms/main'
  let refreshCalls = 0
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    if (String(target) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` })
    }
    if (String(target) === `${issuer}/token`) {
      const body = Object.fromEntries(new URLSearchParams(init.body))
      if (body.grant_type === 'refresh_token') {
        refreshCalls += 1
        // 模拟 Keycloak 轮换：只有第一个 refresh 成功，第二个用旧 token 换会 invalid_grant
        return refreshCalls === 1
          ? Response.json({ access_token: 'user-access-2', refresh_token: 'refresh-2', expires_in: 300, token_type: 'Bearer' })
          : Response.json({ error: 'invalid_grant', error_description: 'Token is not active' }, { status: 400 })
      }
      return Response.json({ access_token: 'connector-token', token_type: 'Bearer', expires_in: 120 })
    }
    throw new Error(`unexpected provider request: ${target}`)
  })

  const config = {
    llm: { configSecret: 'pg-integration-secret' },
    auth: { oidc: { enabled: true, issuer, clientId: 'agentpod', clientSecret: 'secret', redirectUri: 'https://app.invalid/v1/auth/oidc/callback' } },
    mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: true } },
  }
  const brokerA = createConnectorTokenBroker({ config, storage: storageA, logger: silent })
  const brokerB = createConnectorTokenBroker({ config, storage: storageB, logger: silent })
  await brokerA.saveUserTokens('alice', { accessToken: 'user-access-1', refreshToken: 'refresh-1', expiresAt: Date.now() - 1000 })

  const [tokenA, tokenB] = await Promise.all([brokerA.accessToken('alice'), brokerB.accessToken('alice')])
  assert.equal(tokenA, 'connector-token')
  assert.equal(tokenB, 'connector-token')
  // advisory lock 串行化：第二个请求复用第一个刚续期的 access token，不再刷新
  assert.equal(refreshCalls, 1)

  const stored = await storageA.mapFor('oidc-tokens', 'alice').get('token')
  const saved = JSON.parse(createSecretBox({ passphrase: 'pg-integration-secret' }).open(stored.sealed))
  assert.equal(saved.refreshToken, 'refresh-2')
  assert.equal(saved.accessToken, 'user-access-2')
})

test('shared Prisma pool handles concurrent users without connection starvation', { skip: process.env.MCP_PG_INTEGRATION !== '1' }, async t => {
  const name = `mcp-stress-${randomUUID()}`
  const password = randomUUID()
  const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  docker(['run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:16'])
  t.after(() => docker(['rm', '-f', '-v', name]))
  const sql = (db, input) => docker(['exec', '-i', name, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db], input)
  for (let i = 0; ; i++) {
    try { docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); break } catch (error) {
      if (i >= 60) throw error
      await delay(500)
    }
  }
  sql('postgres', readFileSync(new URL('../prisma/migrations/20261212122147_init/migration.sql', import.meta.url), 'utf8'))
  const port = docker(['port', name, '5432/tcp']).split(':').pop()
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const silent = { info() {}, warn() {}, error() {} }
  // 所有 broker 共享同一个 PrismaClient/pool，正是评审复现连接耗尽的条件
  const storage = await createStorage({ config: { database: { url } }, logger: silent })
  t.after(async () => { await storage.client.$disconnect() })

  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const issuer = 'https://kc.stress.invalid/realms/main'
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    if (String(target) === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` })
    }
    if (String(target) === `${issuer}/token`) {
      const body = Object.fromEntries(new URLSearchParams(init.body))
      if (body.grant_type === 'refresh_token') {
        await delay(20)
        const user = body.refresh_token.replace(/^refresh-/, '')
        return Response.json({ access_token: `user-access-${user}`, refresh_token: `refresh2-${user}`, expires_in: 300, refresh_expires_in: 3600, token_type: 'Bearer' })
      }
      return Response.json({ access_token: `connector-${body.subject_token}`, token_type: 'Bearer', expires_in: 120 })
    }
    throw new Error(`unexpected provider request: ${target}`)
  })
  const config = {
    llm: { configSecret: 'stress-secret' },
    auth: { oidc: { enabled: true, issuer, clientId: 'agentpod', clientSecret: 'secret', redirectUri: 'https://app.invalid/v1/auth/oidc/callback' } },
    mcp: { enabled: true, tokenExchange: { enabled: true, audience: 'mcp-connectors', servers: ['*'], allowLocalLogout: true } },
  }
  const brokers = Array.from({ length: 20 }, () => createConnectorTokenBroker({ config, storage, logger: silent }))
  for (const count of [10, 20]) {
    const users = Array.from({ length: count }, (_, i) => `stress-${count}-${i}`)
    for (const user of users) {
      await brokers[0].saveUserTokens(user, { accessToken: 'initial', refreshToken: `refresh-${user}`, expiresAt: Date.now() - 1000 })
    }
    const results = await Promise.allSettled(users.map((user, i) => brokers[i].accessToken(user)))
    const failures = results.filter(result => result.status === 'rejected')
    assert.deepEqual(failures.map(result => result.reason?.message), [])
    assert.ok(results.every(result => result.value.startsWith('connector-user-access-')))
  }
})
