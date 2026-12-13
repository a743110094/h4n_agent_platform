import test from 'node:test'
import assert from 'node:assert/strict'

// Run with: node --test web/test/login.test.js
async function installBrowser() {
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k),
  } })
  // Import Vue before installing the minimal browser facade.
  await import('vue')
  globalThis.document = { documentElement: { dataset: {} } }
  globalThis.window = { addEventListener() {} }
  globalThis.location = new URL('https://example.test/?keep=1&oidc_code=once#anchor')
  globalThis.history = { replaceState(_, __, path) { location.href = new URL(path, location).href } }
  return storage
}

test('startup consumes OIDC callbacks before protected requests', async t => {
  const storage = await installBrowser()
  const { boot, state } = await import('../src/stores/app.js')
  const { api, loginMethods } = await import('../src/lib/api.js')
  let exchanged = 0
  let mode = 'password'
  let failExchange = false
  let rejectProtected = false
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    let body = {}
    if (path === '/healthz') body = { authMode: mode, features: { oidcLogin: true, passwordLogin: false } }
    else if (path === '/v1/auth/oidc/exchange') {
      assert.equal(location.search + location.hash, '?keep=1#anchor')
      assert.deepEqual(JSON.parse(options.body), { code: 'once' })
      exchanged++
      if (failExchange) return Response.json({ message: 'code expired' }, { status: 401 })
      body = { token: 'jwt' }
    } else if (rejectProtected) return Response.json({ message: 'expired' }, { status: 401 })
    else if (mode !== 'dev') assert.equal(options.headers.Authorization, 'Bearer jwt')
    return Response.json(body)
  })
  await boot()
  assert.equal(exchanged, 1)
  assert.equal(state.needLogin, false)
  assert.equal(storage.get('ap.authToken'), 'jwt')
  assert.deepEqual(loginMethods(state.health), { password: false, oidc: true })
  rejectProtected = true
  await assert.rejects(api.models())
  assert.equal(state.needLogin, true)
  assert.equal(storage.has('ap.authToken'), false)
  await boot()
  assert.equal(exchanged, 1)
  assert.equal(state.needLogin, true)
  location.search = '?oidc_error=100%25&oidc_code=unused&keep=1'
  await boot()
  assert.equal(state.loginError, '100%')
  assert.equal(location.search + location.hash, '?keep=1#anchor')
  assert.equal(exchanged, 1)
  failExchange = true
  location.search = '?keep=1&oidc_code=once'
  await boot()
  assert.equal(state.loginError, 'code expired')
  assert.equal(state.needLogin, true)
  assert.equal(exchanged, 2)
  mode = 'dev'
  rejectProtected = false
  await boot()
  assert.equal(state.needLogin, false)
  assert.equal(storage.get('ap.devUsername'), 'dev')
})

test('overlay renders each enabled method once', async t => {
  await installBrowser()
  const { createServer } = await import('vite')
  const { fileURLToPath } = await import('node:url')
  const server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { middlewareMode: true, hmr: false }, appType: 'custom' })
  t.after(() => server.close())
  const { createSSRApp } = await import('vue')
  const { renderToString } = await import('vue/server-renderer')
  const { default: Overlay } = await server.ssrLoadModule('/src/modules/account/components/LoginOverlay.vue')
  const { state } = await server.ssrLoadModule('/src/stores/app.js')
  for (const [passwordLogin, oidcLogin] of [[true,false], [false,true], [true,true]]) {
    state.health = { authMode: 'password', features: { passwordLogin, oidcLogin } }
    const html = await renderToString(createSSRApp(Overlay))
    assert.equal((html.match(/id="login-pass"/g) || []).length, Number(passwordLogin))
    assert.equal((html.match(/使用 SSO 登录/g) || []).length, Number(oidcLogin))
  }
})
