/* global URL, Response, location, sessionStorage */
import test from 'node:test'
import assert from 'node:assert/strict'

// Run with: node --test web/test/login.test.js
async function installBrowser() {
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k),
  } })
  const session = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: k => session.get(k), setItem: (k,v) => session.set(k,v), removeItem: k => session.delete(k),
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
  location.href = 'https://example.test/?oidc_error=100%25&oidc_code=unused&keep=1'
  await boot()
  assert.equal(state.loginError, '100%')
  assert.equal(location.pathname + location.search, '/login')
  assert.equal(exchanged, 1)
  failExchange = true
  location.href = 'https://example.test/?keep=1&oidc_code=once#anchor'
  await boot()
  assert.equal(state.loginError, 'code expired')
  assert.equal(state.needLogin, true)
  assert.equal(exchanged, 2)
  failExchange = false
  location.href = 'https://example.test/?keep=1&oidc_code=once#anchor'
  await boot()
  assert.equal(location.pathname, '/login')
  assert.ok(state.loginError)
  assert.equal(storage.has('ap.authToken'), false)
  await assert.rejects(api.models())
  assert.equal(location.pathname, '/login')
  mode = 'dev'
  rejectProtected = false
  await boot()
  assert.equal(state.needLogin, false)
  assert.equal(storage.get('ap.devUsername'), 'dev')
})

test('direct /login checks a stored token once and clears it on 401', async t => {
  const storage = await installBrowser()
  const { boot, initRoute, state } = await import('../src/stores/app.js')
  const { clearOidcAttempt, setAuthToken } = await import('../src/lib/api.js')
  clearOidcAttempt()
  state.loginError = ''
  state.needLogin = false
  location.href = 'https://example.test/login?next=1'
  location.replace = path => { throw new Error(`unexpected replace: ${path}`) }
  location.assign = path => { throw new Error(`unexpected assign: ${path}`) }
  let meCalls = 0
  t.mock.method(globalThis, 'fetch', async path => {
    if (path === '/healthz') return Response.json({ authMode: 'password', features: { passwordLogin: true, oidcLogin: true } })
    if (path === '/v1/auth/me') meCalls++
    return Response.json({}, { status: 401 })
  })
  await boot()
  assert.equal(state.needLogin, true)
  assert.equal(state.loginError, '')
  assert.equal(location.pathname + location.search, '/login?next=1')
  assert.equal(meCalls, 0)

  setAuthToken('expired')
  initRoute()
  await boot()
  assert.equal(meCalls, 1)
  assert.equal(storage.has('ap.authToken'), false)
  assert.equal(state.needLogin, true)
  assert.equal(location.pathname + location.search, '/login?next=1')
  await boot()
  assert.equal(meCalls, 1)
  state.needLogin = false
})

test('only current 401 redirects once and preserves a safe deep link', async t => {
  await installBrowser()
  const { boot, state } = await import('../src/stores/app.js')
  const { api, setAuthToken, takeLoginTarget, clearOidcAttempt } = await import('../src/lib/api.js')
  clearOidcAttempt()
  const jumps = []
  location.replace = path => jumps.push(path)
  location.href = 'https://example.test/c/x?q=1#h'
  let oidcLogin = false
  t.mock.method(globalThis, 'fetch', async path => path === '/healthz'
    ? Response.json({ authMode: 'password', features: { oidcLogin, passwordLogin: true } })
    : Response.json({ message: 'expired' }, { status: 401 }))
  await boot()
  assert.equal(location.pathname, '/login')
  assert.equal(takeLoginTarget(), '/c/x?q=1#h')
  for (const bad of ['//example.org', '/\\example.org', '/login', '/?oidc_code=x', 'https://example.org']) {
    sessionStorage.setItem('ap.oidcReturnTo', bad)
    assert.equal(takeLoginTarget(), '/')
  }
  oidcLogin = true
  await boot()
  assert.deepEqual(jumps, [])
  state.needLogin = false
  location.href = 'https://example.test/c/x?q=1#h'
  setAuthToken('old')
  const pending = api.models()
  setAuthToken('new')
  await assert.rejects(pending)
  assert.deepEqual(jumps, [])
  await Promise.allSettled([api.models(), api.models()])
  assert.deepEqual(jumps, ['/v1/auth/oidc/login?returnTo=' + encodeURIComponent('/c/x?q=1#h')])
  assert.equal(takeLoginTarget(), '/c/x?q=1#h')
  assert.equal(takeLoginTarget(), '/')
})

test('overlay renders each enabled method once', async t => {
  await installBrowser()
  const { createServer } = await import('vite')
  const { fileURLToPath } = await import('node:url')
  const server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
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
