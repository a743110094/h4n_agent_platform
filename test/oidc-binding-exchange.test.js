import test from 'node:test'
import assert from 'node:assert/strict'
import { createOidcExchange } from '../src/http/server.js'
import { createUserStore } from '../src/identity/user-store.js'

test('OIDC exchange requires the issuing browser, expires, and cannot be replayed', () => {
  let time = 0
  const { issueOidcCode, consumeOidcCode } = createOidcExchange(() => time)
  const payload = { browser: 'browser-a', token: 'token' }
  const code = issueOidcCode(payload)
  assert.equal(consumeOidcCode(code, ''), null)
  assert.equal(consumeOidcCode(code, 'browser-b'), null)
  assert.equal(consumeOidcCode(code, payload.browser).token, 'token')
  assert.equal(consumeOidcCode(code, payload.browser), null)
  const expired = issueOidcCode(payload)
  time = 60_000
  assert.equal(consumeOidcCode(expired, payload.browser), null)
})

function fixture() {
  const accounts = new Map(), subjects = new Map(), emailWrites = new Map()
  const storage = { globalMap: name => {
    const m = name === 'accounts' ? accounts : name === 'oidc-subjects' ? subjects : emailWrites
    return { delete: k => m.delete(k), get: k => m.get(k), page: () => ({ items: [...m.values()] }),
      putIfAbsent(k, v) { if (!m.has(k)) m.set(k, v); return m.get(k) },
      update(k, fn) { if (m.has(k)) m.set(k, fn(m.get(k))); return m.get(k) },
      merge(k, patch) { return this.update(k, r => ({ ...r, ...patch })) },
    }
  } }
  return { records: accounts, users: createUserStore({ storage, config: {} }), storage }
}

const id = { issuer: 'https://idp.example', sub: 'subject', usernameHint: 'alice', verifiedEmail: 'alice@example.org' }
const local = { username: 'alice', email: id.verifiedEmail, password: 'password123' }

test('OIDC binds issuer and subject, not a local account with matching email', async () => {
  const { records, users } = fixture()
  await users.create({ ...local, trustEmail: true, role: 'admin' })
  assert.equal(await users.resolveOidc(id), null)
  const user = await users.resolveOidc({ ...id, auto: true })
  assert.notEqual(user.username, 'alice')
  assert.equal(user.role, 'user')
  assert.equal(user.email, '')
  assert.equal((await users.resolveOidc({ ...id, verifiedEmail: '' })).username, user.username)
  assert.equal(await users.resolveOidc({ ...id, issuer: 'https://other.example' }), null)
  records.get(user.username).disabled = true
  assert.equal(await users.resolveOidc({ ...id, auto: true }), null)
})

test('reject mode links a trusted address atomically and rejects a competing subject', async () => {
  const { users, storage } = fixture()
  await users.create(local, { trustEmail: true })
  assert.equal(await users.resolveOidc({ ...id, verifiedEmail: '' }), null)
  const peer = createUserStore({ storage, config: {} })
  const attempts = [id, { ...id, sub: 'other', auto: true }]
  const results = await Promise.all([users.resolveOidc(attempts[0]), peer.resolveOidc(attempts[1])])
  assert.equal(results.filter(r => r?.username === 'alice').length, 1)
  assert.equal(results.filter(r => r === null).length, 1)
  const winner = attempts[results.findIndex(Boolean)]
  assert.equal((await users.resolveOidc({ ...winner, verifiedEmail: '', usernameHint: 'renamed' })).username, 'alice')
})

test('only successful OTP activation makes the pending email eligible', async () => {
  const { users } = fixture()
  await users.create({ ...local, activated: false })
  assert.equal(await users.resolveOidc(id), null)
  const { code } = await users.issueActivationCode(local)
  assert.equal((await users.verifyActivationCode({ ...local, code })).ok, true)
  assert.equal((await users.resolveOidc(id)).username, 'alice')
})

test('concurrent stores cannot create duplicate emails and legacy ambiguity fails closed', async () => {
  const { users, records, storage } = fixture()
  const peer = createUserStore({ storage, config: {} })
  const results = await Promise.allSettled([users.create(local, { trustEmail: true }),
    peer.create({ ...local, username: 'second' }, { trustEmail: true })])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  records.set('legacy', { ...local, username: 'legacy' })
  assert.equal(await users.resolveOidc({ ...id, auto: true }), null)
})

test('concurrent JIT uses one subject reservation despite different username hints', async () => {
  const { users, storage, records } = fixture()
  const peer = createUserStore({ storage, config: {} })
  const results = await Promise.all([users.resolveOidc({ ...id, auto: true }), peer.resolveOidc({ ...id, usernameHint: 'bob', auto: true })])
  assert.equal(records.size, 1)
  assert.equal(results[0].username, results[1].username)
  assert.ok(['alice', 'bob'].includes(results[0].username))
  assert.equal(results[0].role, 'user')
})

test('two subjects racing for the same configured username get distinct ordinary accounts', async () => {
  const { users, storage } = fixture()
  const peer = createUserStore({ storage, config: {} })
  const first = { ...id, usernameHint: 'staff-42', verifiedEmail: '', auto: true }
  const second = { ...first, sub: 'another' }
  const [a, b] = await Promise.all([users.resolveOidc(first), peer.resolveOidc(second)])
  assert.notEqual(a.username, b.username)
  assert.ok([a.username, b.username].includes('staff-42'))
  for (const [claims, user] of [[first, a], [second, b]]) {
    assert.equal(user.role, 'user')
    assert.equal((await users.resolveOidc({ ...claims, auto: false, usernameHint: 'changed' })).username, user.username)
  }
})
