import test from 'node:test'
import assert from 'node:assert/strict'

const cells = new Map()
globalThis.localStorage = {
  getItem: key => cells.get(key) ?? null,
  setItem: (key, value) => cells.set(key, value),
  removeItem: key => cells.delete(key),
}
const sessionCells = new Map()
globalThis.sessionStorage = {
  getItem: key => sessionCells.get(key) ?? null,
  setItem: (key, value) => sessionCells.set(key, String(value)),
  removeItem: key => sessionCells.delete(key),
}
globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({ content: {} }) }
globalThis.window = { addEventListener() {} }
globalThis.location = new URL('http://localhost/')
globalThis.history = { pushState() {}, replaceState() {} }
const { initRoute, boot, state, send, authUnknown } = await import('./src/stores/app.js')

const { targetUnavailable } = await import('./src/stores/chat.js')

async function enter(search, { denied = false, password = false, pathname = '/', access = 'missing', oidc = false } = {}) {
  cells.clear()
  Object.assign(location, { search, pathname })
  Object.assign(state, { booted: false, authReady: false, needLogin: false, banner: '', loadingSession: false, sessions: [], agents: [], turns: [], draft: '' })
  const requests = []
  globalThis.fetch = async (url, options) => {
    const path = url.split('?')[0]
    requests.push({ path, ...options })
    if (path === '/healthz') return Response.json({ authMode: password ? 'password' : 'none', features: { agents: true, oidcLogin: oidc } })
    if (path === '/v1/auth/oidc/exchange') return Response.json({ token: 'oidc-jwt', expiresAt: Date.now() + 3600_000, username: 'tester' })
    if (path === '/v1/models') return Response.json({ models: [{ id: 'test-model' }], faux: false, fauxModelId: null, user: { username: 'tester' } })
    if (path === '/v1/auth/me') return denied || (password && !new URLSearchParams(location.search).has('embed'))
      ? Response.json({}, { status: 401 }) : Response.json({ username: 'tester' })
    if (path === '/v1/agents') return Response.json({ agents: [{ id: 'chosen' }, { id: 'old' }, { id: 'gone', archived: true }] })
    if (path === '/v1/agent-market') return Response.json({ agents: [{ id: 'market_a_123456789abc' }] })
    if (path === '/v1/agents/access') return access === 'error' ? Response.json({}, { status: 500 }) : Response.json({ status: access })
    if (path === '/v1/sessions') return Response.json({ sessions: [{ sessionKey: 'prior', agentId: 'old' }] })
    if (path === '/v1/sessions/prior') return Response.json({ agentId: 'old', messages: [] })
    if (path === '/v1/chat/stream') return new Response('event: final\ndata: {"text":"ok"}\n\n')
    return Response.json({})
  }
  initRoute()
  if (state.embed) {
    assert.equal(state.needLogin, false)
    assert.equal(authUnknown(), true)
  }
  await boot()
  return requests
}

async function post(requests) {
  state.draft = 'hello'
  await send()
  return requests.filter(r => r.path === '/v1/chat/stream').map(r => JSON.parse(r.body))
}

test('市场链接可发送，切换账号后不复用旧权限', async () => {
  const id = 'market_a_123456789abc'
  const calls = await enter(`?embed=1&history=0&agentId=${id}`)
  assert.equal((await post(calls))[0].agentId, id)
  state.user = { username: 'another' }
  assert.equal((await post(calls)).length, 1)
})

test('内嵌不可用时准确提示并阻止发送', async () => {
  for (const [access, message] of [
    ['private', '这是私有智能体，不允许访问。'], ['offline', '智能体已下线。'],
    ['missing', '智能体不存在。'], ['archived', '智能体已归档。'],
    ['invalid', '智能体链接无效。'], ['error', '智能体加载失败，请重试。'],
  ]) {
    const id = access === 'offline' ? 'market_a_111111111111' : 'a_111111111111'
    const calls = await enter(`?embed=1&agentId=${id}`, { access })
    assert.equal(targetUnavailable(), message)
    assert.deepEqual(await post(calls), [])
  }
})

test('普通模式恢复原会话，不加 embed；password 无本地身份直接登录', async () => {
  const calls = await enter('')
  const [body] = await post(calls)
  assert.equal(body.sessionKey, 'prior')
  assert.equal(body.agentId, 'old')
  assert.ok(!('embed' in body))
  const deniedCalls = await enter('', { password: true })
  assert.deepEqual(deniedCalls.map(r => r.path), ['/healthz', '/v1/auth/me'])
  assert.equal(state.needLogin, true)
})

test('history=0 跳过历史；agentId 单独指定不被最近会话覆盖', async () => {
  const calls = await enter('?history=0', { pathname: '/c/prior' })
  assert.notEqual(state.activeKey, 'prior')
  assert.ok(!calls.some(r => r.path.startsWith('/v1/sessions')))
  const [body] = await post(await enter('?agentId=chosen'))
  assert.equal(body.agentId, 'chosen')
  assert.notEqual(body.sessionKey, 'prior')
  assert.ok(!('embed' in body))
})

test('网关身份成功，内嵌同页两轮同键，再进换键', async () => {
  const query = '?embed=1&history=0&agentId=chosen&token=ignored'
  const calls = await enter(query, { password: true, pathname: '/c/prior' })
  assert.equal(calls[1].path, '/v1/auth/me')
  assert.equal(calls[1].credentials, 'include')
  assert.deepEqual(calls[1].headers, {})
  assert.equal(state.needLogin, false)
  await post(calls)
  const bodies = await post(calls)
  assert.equal(bodies.length, 2)
  const key = bodies[0].sessionKey
  assert.match(key, /^s_/)
  for (const body of bodies) {
    assert.equal(body.embed, 1)
    assert.equal(body.agentId, 'chosen')
    assert.equal(body.sessionKey, key)
  }
  assert.ok(!calls.some(r => r.path.startsWith('/v1/sessions')))
  await enter(query)
  assert.notEqual(state.activeKey, key)
})

test('网关 401 只提示登录失效，不弹密码框、不跳转、不继续加载或发送', async () => {
  const calls = await enter('?embed=1&agentId=chosen', { denied: true, password: true })
  assert.equal(state.needLogin, false)
  assert.equal(state.loginError, '')
  assert.equal(state.banner, '登录已失效，请在宿主应用中重新登录')
  assert.deepEqual(await post(calls), [])
  assert.deepEqual(calls.map(r => r.path), ['/healthz', '/v1/auth/me'])
})

test('内嵌缺失、空、不可见、归档目标均不发送，不改投其他角色', async () => {
  for (const suffix of ['', '&agentId=', '&agentId=missing', '&agentId=gone']) {
    const calls = await enter('?embed=1' + suffix)
    assert.deepEqual(await post(calls), [])
    assert.equal(state.draft, 'hello')
  }
  const calls = await enter('?embed=1&agentId=chosen', { pathname: '/c/prior' })
  const [body] = await post(calls)
  assert.notEqual(body.sessionKey, 'prior')
  assert.equal(body.agentId, 'chosen')
})

test('内嵌 OIDC 回调成功兑换令牌并继续启动，失败只提示不弹密码框', async () => {
  const calls = await enter('?embed=1&agentId=chosen&oidc_code=abc', { oidc: true })
  assert.equal(state.user.username, 'tester')
  assert.equal(state.banner, '')
  assert.equal(state.needLogin, false)
  assert.ok(calls.some(r => r.path === '/v1/auth/oidc/exchange'))
  await enter('?embed=1&agentId=chosen&oidc_error=boom', { oidc: true })
  assert.equal(state.banner, 'boom')
  assert.equal(state.needLogin, false)
})

test('内嵌 OIDC 开启：401 自动跳 SSO 带 returnTo，同标签页不重复跳', async () => {
  const { clearOidcAttempt } = await import('./src/lib/api.js')
  sessionCells.clear()
  clearOidcAttempt()
  const jumps = []
  location.replace = path => jumps.push(path)
  await enter('?embed=1&agentId=chosen', { denied: true, oidc: true })
  const target = '/?embed=1&agentId=chosen'
  assert.deepEqual(jumps, ['/v1/auth/oidc/login?returnTo=' + encodeURIComponent(target)])
  assert.equal(sessionStorage.getItem('ap.oidcReturnTo'), target)
  assert.equal(sessionStorage.getItem('ap.oidcAttempted'), '1')
  await boot()
  assert.equal(jumps.length, 1)
})
