/* global URL, Response, location */
import test from 'node:test'
import assert from 'node:assert/strict'

async function installBrowser() {
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
  } })
  const session = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => session.get(key), setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key),
  } })
  await import('vue')
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.window = { addEventListener() {} }
  globalThis.location = new URL('https://example.test/')
  globalThis.history = { replaceState(_, __, path) { location.href = new URL(path, location).href } }
  return storage
}

test('logout failure keeps a visible error on the login page while clearing local session', async t => {
  const storage = await installBrowser()
  storage.set('ap.authToken', 'jwt')
  const { logout, state } = await import('../src/stores/app.js')
  const { setAuthToken, getAuthToken } = await import('../src/lib/api.js')
  setAuthToken('jwt')
  state.user = { username: 'alice' }
  state.account = { username: 'alice', role: 'user' }
  t.mock.method(globalThis, 'fetch', async path => {
    assert.equal(path, '/v1/auth/logout')
    return Response.json({ message: 'revocation unavailable' }, { status: 502 })
  })

  await logout()
  assert.equal(getAuthToken(), '')
  assert.equal(state.needLogin, true)
  assert.match(state.loginError, /服务端登出清理失败/)
  assert.equal(state.user, null)
  assert.equal(state.account, null)
})

test('successful logout clears the login error', async t => {
  const storage = await installBrowser()
  storage.set('ap.authToken', 'jwt')
  const { logout, state } = await import('../src/stores/app.js')
  const { setAuthToken } = await import('../src/lib/api.js')
  setAuthToken('jwt')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }))

  await logout()
  assert.equal(state.needLogin, true)
  assert.equal(state.loginError, '')
})
