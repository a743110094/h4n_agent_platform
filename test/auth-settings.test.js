import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig, validate } from '../src/config.js'
import { applyAuthSettings, createSettingsStore } from '../src/settings/store.js'

const password = 'auth.password.enabled'
const oidc = 'auth.oidc.enabled'

test('competing disable and reset use committed values, not a stale store cache', async () => {
  const rows = new Map()
  const systemSetting = {
    findMany: async () => [...rows.values()],
    upsert: async ({ create }) => rows.set(create.code, create),
  }
  let lock = Promise.resolve()
  const client = { systemSetting, async $transaction(fn) {
    let unlock
    try {
      return await fn({ systemSetting, async $executeRaw([sql]) {
        assert.match(sql, /LOCK TABLE system_settings IN SHARE ROW EXCLUSIVE MODE/)
        const previous = lock
        lock = new Promise(resolve => { unlock = resolve })
        await previous
      } })
    } finally { unlock?.() }
  } }
  const first = createSettingsStore({ client })
  const second = createSettingsStore({ client })
  await assert.rejects(first.set(oidc, true), /Client ID/)
  await first.set('auth.oidc.client_id', 'test-client')
  await first.set('auth.oidc.issuer', 'https://idp.example')
  await first.set('auth.oidc.redirect_uri', 'https://app.example/v1/auth/oidc/callback')
  await first.set(oidc, true)
  const results = await Promise.allSettled([first.set(password, false), second.resetToDefault(oidc)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(results.find(r => r.status === 'rejected').reason.message, /至少需要开启/)
  await second.load()
  assert.ok(second.get(password) || second.get(oidc))
  await assert.rejects(first.set('auth.oidc.client_secret', 'secret'), /LLM_CONFIG_SECRET/)
  assert.ok(!rows.has('auth.oidc.client_secret'))
  const encrypted = createSettingsStore({ client, configSecret: 'test-passphrase' })
  await encrypted.set('auth.oidc.client_secret', 'test-secret')
  assert.notEqual(rows.get('auth.oidc.client_secret').value, 'test-secret')
  await encrypted.load()
  assert.equal(encrypted.get('auth.oidc.client_secret'), 'test-secret')
  assert.match(encrypted.listForAdmin('auth').find(item => item.secret).value, /•/)
  await encrypted.resetToDefault('auth.oidc.client_secret')
  assert.equal(encrypted.get('auth.oidc.client_secret'), '')
})

test('OIDC-only startup validates persisted switches rather than password defaults', async () => {
  const config = loadConfig({ cwd: '/nonexistent', deferAuthSettings: true, env: {
    AUTH_MODE: 'password', LLM_MODE: 'faux', SANDBOX_MODE: 'none',
    AUTH_ALLOW_REGISTER: 'false', DATABASE_URL: 'postgresql://u:p@localhost/ap',
  } })
  assert.throws(() => validate(config), /CONSOLE_USERS/)
  const store = createSettingsStore({ client: { systemSetting: { findMany: async () => [
    { code: password, value: 'false' }, { code: oidc, value: 'true' },
  ] } } })
  await store.load()
  applyAuthSettings(config, store)
  assert.doesNotThrow(() => validate(config))
})

test('missing persistence does not change runtime settings', async () => {
  const store = createSettingsStore({ client: null })
  await assert.rejects(store.set(oidc, true), /持久化/)
  assert.equal(store.get(oidc), false)
})
