/**
 * 冷启动的第一帧落在哪一页（`initRoute`）。
 *
 * ── 为什么要钉住它 ──────────────────────────────────────────────────────
 *
 * 这套界面的"页面"是一份状态，而**状态的初值不是地址**。从前地址要等 boot 那一串
 * 请求排完才被读进来（healthz、模型、技能、会话列表…），中间界面已经画出来了，
 * 画的是初值 —— 也就是聊天页。于是刷新 `/admin/models` 的观感是"先开对话，
 * 再跳过去"，跟地址栏是装饰品没有区别。
 *
 * `initRoute()` 把这件事提到 mount 之前同步做完（见 web/src/main.js）。它坏掉不会
 * 报任何错：构建照绿、跑起来也能用，只是每次刷新都先闪一下别的页面 ——
 * 这正是没有用例就一定会悄悄回退的那类行为。
 *
 * 另一半（状态 → 地址）在 web-url-sync.test.js，翻译层在 web-route.test.js。
 *
 * vue 装在 web/node_modules 下（前端是独立的 npm 工程），解析不到就跳过：
 * 根目录 `npm test` 不该因为没跑过 `npm run web:install` 就红。
 */
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web')
const require = createRequire(path.join(webDir, 'noop.js'))

/**
 * store 在**模块加载时**就要读 localStorage 和 document（主题、面板宽度），
 * 所以这几个全局得先摆好。摆的是最小替身而不是 jsdom，理由见 web-url-sync.test.js。
 */
const cells = new Map()
function installBrowserGlobals() {
  globalThis.localStorage = {
    getItem: (key) => (cells.has(key) ? cells.get(key) : null),
    setItem: (key, value) => cells.set(key, String(value)),
    removeItem: (key) => cells.delete(key),
  }
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement: () => ({ content: {}, setAttribute() {}, innerHTML: '' }),
  }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.location = { pathname: '/', search: '', hash: '', origin: 'http://127.0.0.1:8787' }
  globalThis.history = { pushState() {}, replaceState() {} }
}

let vuePath
try {
  vuePath = require.resolve('vue')
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' || !error.message.startsWith("Cannot find module 'vue'")) throw error
}
if (vuePath) installBrowserGlobals()
const store = vuePath ? await import('../web/src/stores/app.js') : null

test('admin market: auth gate, preset toggle, reload, retry and stale responses', { skip: !store }, async (t) => {
  const { state, useAdminAgentMarket } = store
  const { api } = await import('../web/src/lib/api.js')
  const { effectScope } = require('vue')
  const scope = effectScope()
  t.after(() => scope.stop())
  const original = Object.fromEntries(['view', 'adminTab', 'features', 'authReady', 'needLogin', 'account'].map(key => [key, state[key]]))
  t.after(() => Object.assign(state, original))
  const preset = { id: '', author: '平台', name: '预置', featured: false }
  const published = { id: 'market_one', author: 'alice', name: '应用', featured: true }
  const list = t.mock.method(api, 'agentMarket', async () => ({ agents: [{ ...preset }, { ...published }] }))
  const patch = t.mock.method(api, 'setAgentFeatured', async (id, featured) => {
    const agent = id === '' ? preset : published
    agent.featured = featured
    return { ok: true }
  })
  Object.assign(state, { view: 'admin', adminTab: 'market', features: { agents: true }, authReady: true, needLogin: false, account: { username: 'alice', role: 'user' } })
  const { market, refresh } = scope.run(useAdminAgentMarket)
  await refresh(published)
  state.needLogin = true
  state.account.role = 'admin'
  await refresh(published)
  state.features.agents = false
  state.needLogin = false
  await refresh(published)
  assert.equal(list.mock.callCount(), 0)
  assert.equal(patch.mock.callCount(), 0)
  state.features.agents = true
  assert.equal(market.busy, true)
  await refresh(preset) // no write during the initial load
  assert.equal(patch.mock.callCount(), 0)
  await refresh(market.agents[0])
  await refresh(market.agents[1])
  assert.deepEqual(patch.mock.calls.map(c => c.arguments), [['', true], ['market_one', false]])
  assert.deepEqual(market.agents.map(agent => agent.featured), [true, false])
  assert.equal(list.mock.callCount(), 3)
  list.mock.mockImplementationOnce(async () => { throw new Error('offline') })
  await refresh(market.agents[0])
  assert.equal(market.busy, false)
  assert.equal(market.error, 'offline')
  assert.deepEqual(market.agents, [])
  await refresh()
  assert.equal(market.error, '')
  assert.equal(market.agents[0].featured, false)
  patch.mock.mockImplementationOnce(async () => { throw new Error('forbidden') })
  await refresh(market.agents[0])
  assert.equal(market.error, 'forbidden')
  assert.equal(market.busy, false)
  const pending = refresh()
  state.account = null
  await pending
  assert.deepEqual(market.agents, [])
})

describe('冷启动落在地址说的那一页', { skip: store ? false : '没装 web/node_modules（先跑 npm run web:install）' }, () => {
  const { state, initRoute, authUnknown } = store || {}

  /**
   * 每个用例都从"刚 import 完 state.js"那一刻开始：`initRoute` 改的就是这几个字段，
   * 上一个用例留下的值会让下一个用例测了个寂寞。
   */
  beforeEach(() => {
    cells.clear()
    globalThis.location.pathname = '/'
    Object.assign(state, {
      booted: false,
      authReady: false,
      needLogin: false,
      view: 'chat',
      adminTab: 'users',
      activeKey: 's_initial',
      pendingNew: true,
      loadingSession: false,
    })
  })

  test('/admin/<tab>：第一帧就是管理台的那一页', () => {
    globalThis.location.pathname = '/admin/models'
    initRoute()
    assert.equal(state.view, 'admin')
    assert.equal(state.adminTab, 'models')
  })

  test('地址里写了不认识的管理台页 → 落到第一页，而不是空白', () => {
    globalThis.location.pathname = '/admin/nope'
    initRoute()
    assert.equal(state.view, 'admin')
    assert.equal(state.adminTab, 'users')
  })

  test('/artifacts 与 /market 同理', () => {
    globalThis.location.pathname = '/artifacts/a_1'
    initRoute()
    assert.equal(state.view, 'artifacts')

    state.view = 'chat'
    globalThis.location.pathname = '/market'
    initRoute()
    assert.equal(state.view, 'market')
  })

  /**
   * `/c/<key>` 得连"是哪一条"一起带进来：只把视图设成 chat 的话，第一帧画的是
   * 新对话那屏引导语，等历史回来再被顶掉 —— 同样是画错了页，只是错得不那么显眼。
   */
  test('/c/<key>：会话键当场就位，并且显示成加载中', () => {
    globalThis.location.pathname = '/c/s_target'
    initRoute()
    assert.equal(state.view, 'chat')
    assert.equal(state.activeKey, 's_target')
    assert.equal(state.pendingNew, false, '地址点名了某一条，就不是没落库的新对话')
    assert.equal(state.loadingSession, true)
  })

  test('/ 也是加载中 —— boot 会去开最近那条会话', () => {
    initRoute()
    assert.equal(state.view, 'chat')
    assert.equal(state.loadingSession, true)
    assert.equal(state.activeKey, 's_initial', '没点名哪一条就别动那个键')
  })

  /**
   * 分享页是公开的，它连登录框都不该参与（见 App.vue）。所以 initRoute 在这条
   * 地址上什么都不碰 —— 尤其是不能因为本地记着 password 就把 needLogin 点亮。
   */
  test('/s/<token>：一个字段都不碰', () => {
    cells.set('ap.authMode', 'password')
    globalThis.location.pathname = '/s/tok_1'
    initRoute()
    assert.equal(state.view, 'chat')
    assert.equal(state.needLogin, false)
    assert.equal(state.loadingSession, false)
  })

  describe('要不要先画登录框', () => {
    test('缓存不再直接弹登录框：受保护页等 healthz 后再分流', () => {
      cells.set('ap.authMode', 'password')
      initRoute()
      assert.equal(state.needLogin, false)
      assert.equal(authUnknown(), true)
    })

    test('有令牌就当已登录 —— 真过期了由 401 把登录框叫出来', () => {
      cells.set('ap.authMode', 'password')
      cells.set('ap.authToken', 'jwt')
      initRoute()
      assert.equal(state.needLogin, false)
    })

    test('sso 的登录态是看不见的 Cookie，猜不得', () => {
      cells.set('ap.authMode', 'sso')
      initRoute()
      assert.equal(state.needLogin, false)
    })

    /**
     * 第一次访问：既没有本地身份也没记着登录方式。这时候画应用是赌"已登录"、
     * 画登录框是赌"没登录"，赌输的那一下就是用户看到的闪烁 —— 所以先什么都不画。
     */
    test('第一次访问：healthz 回来之前，答不上就说答不上', () => {
      assert.equal(authUnknown(), true)

      state.authReady = true
      assert.equal(authUnknown(), false, 'healthz 说了就以它为准')

      state.authReady = false
      state.needLogin = true
      assert.equal(authUnknown(), false, '已经确定要去登录页时不用等 healthz')
      state.needLogin = false
    })

    test('本地有身份痕迹时不必等 —— 直接画应用', () => {
      cells.set('ap.authToken', 'jwt')
      assert.equal(authUnknown(), false)
    })
  })
})
