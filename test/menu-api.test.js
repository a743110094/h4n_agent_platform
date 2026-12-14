/**
 * 侧栏菜单：清单由服务端给，后台只管"显不显示 / 排第几"。
 *
 * 这一层测的是那几条**只有走 HTTP 才会犯的错**：
 *
 *   1. 普通用户能不能改全局配置（不能 —— 但它也不是权限，见下）；
 *   2. 藏起来的东西是不是**真的对所有人都没了**（不是只管当前这个请求）；
 *   3. 能不能把"回到配置页的那一项"也藏掉（不能，那等于把门从里面锁上）；
 *   4. 前端拿到的是不是**已经过滤好的清单**（功能没开的、只给管理员的不在里面）。
 *
 * ⚠️ 有一条故意**不测**：隐藏菜单不影响接口。那不是这个功能的性质，而是
 * 接口本来就该自己拦（`/v1/admin/*` 每次都查角色）—— 把这条写成用例，反而会
 * 让人以为"菜单是个权限系统，藏起来就挡住了"。
 */
import { test, describe, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { createServer } from '../src/http/server.js'
import { createIdentityResolver } from '../src/identity/index.js'
import { createUserStore } from '../src/identity/user-store.js'
import { createUsageStore } from '../src/telemetry/usage-store.js'
import { createMenuStore, MENU_CATALOG } from '../src/menu/store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'

const silentLogger = { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger } }

function buildConfig(over = {}) {
  return {
    auth: {
      mode: 'password',
      password: {
        users: 'admin:changeme',
        sessionSecret: 'test-secret-for-menu',
        sessionTtlHours: 24,
        allowRegister: false,
      },
    },
    llm: { mode: 'faux' },
    sandbox: { mode: 'none' },
    limits: { bodyLimitBytes: 256 * 1024, maxConcurrentRuns: 8, maxRunsPerUser: 2 },
    cron: { enabled: false, scheduler: false, credentialMode: 'none' },
    // 记忆开着、其余关着 —— 这样"能看到的"和"本部署没有的"两类都出现在清单里
    memory: { enabled: true },
    projects: { enabled: false },
    artifacts: { enabled: false, allowedOrigins: [] },
    devConsole: false,
    webUi: false,
    ...over,
  }
}

let server
let call

async function startServer(config = buildConfig()) {
  const storage = createMemoryStorage()
  const users = createUserStore({ config, storage, logger: silentLogger })
  await users.seedFromEnv()
  const identity = createIdentityResolver({ config, logger: silentLogger, users })

  const app = createServer({
    config,
    logger: silentLogger,
    identity,
    users,
    menu: createMenuStore({ storage, logger: silentLogger }),
    store: createMemorySessionStore(),
    broker: { getLlmAccess: async () => ({ models: [], user: null }), invalidate() {} },
    runService: {
      snapshot: () => ({ activeRuns: 0, budget: 8, perUserLimit: 2, users: [] }),
      listSkills: () => [], abort: () => ({ ok: true }), execute: async () => ({ runId: 'r', durationMs: 1, finalText: '' }),
    },
    scheduler: { enabled: false, runNow: async () => ({ ok: true }) },
    llmInfoClient: null,
    metrics: { snapshot: () => ({}) },
    usage: createUsageStore({ storage, logger: silentLogger }),
    // 只有 `enabled` 有用：菜单只问"这个部署有没有这一层"，不碰它的方法
    memory: { enabled: true },
  })
  await app.listen(0)
  return { app, base: `http://127.0.0.1:${app.server.address().port}` }
}

function client(base) {
  return async (method, path, { token = '', body } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text()
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
    return { status: response.status, body: parsed }
  }
}

beforeEach(async () => {
  if (server) await server.app.close({ timeoutMs: 500 })
  server = await startServer()
  call = client(server.base)
})
after(async () => {
  if (server) await server.app.close({ timeoutMs: 500 })
})

async function adminToken() {
  const { body } = await call('POST', '/v1/auth/login', { body: { username: 'admin', password: 'changeme' } })
  return body.token
}

/** 建一个普通用户并登录。改菜单是管理员的活，普通用户只在接受端 */
async function userToken(token) {
  await call('POST', '/v1/admin/users', {
    token, body: { username: 'alice', password: 'alice-password' },
  })
  const { body } = await call('POST', '/v1/auth/login', { body: { username: 'alice', password: 'alice-password' } })
  return body.token
}

const ids = (result) => result.body.items.map((item) => item.id)
const find = (result, id) => result.body.items.find((item) => item.id === id)

describe('GET /v1/menu', () => {
  test('没登录不给清单', async () => {
    assert.equal((await call('GET', '/v1/menu')).status, 401)
  })

  /**
   * 前端一个菜单项都不写死，所以这份清单就是侧栏的全部依据。
   * 它必须是**已经过滤好的**：本部署没启用的功能（这里是定时任务、作品）
   * 不该出现 —— 出现了就是一个点了没反应的入口。
   */
  test('只回本部署有、且这个人看得到的项', async () => {
    const token = await adminToken()
    const mine = await call('GET', '/v1/menu', { token })
    assert.equal(mine.status, 200)
    assert.deepEqual(ids(mine), ['skills', 'memory', 'connectors', 'admin'])

    // 每一项只带画它自己需要的东西，配置字段一个都没有
    assert.deepEqual(Object.keys(find(mine, 'skills')).sort(), ['badge', 'icon', 'id', 'label', 'target'])

    const alice = await userToken(token)
    assert.deepEqual(ids(await call('GET', '/v1/menu', { token: alice })), ['skills', 'memory', 'connectors'])
  })
})

describe('PATCH /v1/admin/menu', () => {
  test('普通用户不能改（能改就等于能改所有人的侧栏）', async () => {
    const token = await adminToken()
    const alice = await userToken(token)
    const { status } = await call('PATCH', '/v1/admin/menu', {
      token: alice, body: { items: [{ id: 'skills', enabled: false }] },
    })
    assert.equal(status, 403)
    // 而且没改成
    assert.ok(ids(await call('GET', '/v1/menu', { token })).includes('skills'))
  })

  test('藏一项：对所有人都不再下发（不是只管当前这个请求）', async () => {
    const token = await adminToken()
    const alice = await userToken(token)

    const patched = await call('PATCH', '/v1/admin/menu', {
      token, body: { items: [{ id: 'skills', enabled: false }] },
    })
    assert.equal(patched.status, 200)
    assert.equal(find(patched, 'skills').enabled, false, '响应里要回改完的样子，界面据它刷新')

    assert.deepEqual(ids(await call('GET', '/v1/menu', { token })), ['memory', 'connectors', 'admin'])
    assert.deepEqual(ids(await call('GET', '/v1/menu', { token: alice })), ['memory', 'connectors'])
  })

  test('打开回来也算一次改动（不是"没配过 = 显示"才叫默认）', async () => {
    const token = await adminToken()
    await call('PATCH', '/v1/admin/menu', { token, body: { items: [{ id: 'cron', enabled: false }] } })
    const back = await call('PATCH', '/v1/admin/menu', { token, body: { items: [{ id: 'cron', enabled: true }] } })
    assert.equal(find(back, 'cron').enabled, true)
  })

  /**
   * 管理员控制台那一项是**回到这个配置页的入口**。藏掉之后 /admin/menu 仍然打得开，
   * 但下一个管理员不会知道要去手打它 —— 与"不能禁用自己"同一个道理。
   */
  test('不能藏掉管理员控制台', async () => {
    const token = await adminToken()
    const { status, body } = await call('PATCH', '/v1/admin/menu', {
      token, body: { items: [{ id: 'admin', enabled: false }] },
    })
    assert.equal(status, 400)
    assert.match(body.message, /不能隐藏/)
  })

  test('没有的菜单项 / 空改动都被挡下来，而不是安静地写进去', async () => {
    const token = await adminToken()
    assert.equal((await call('PATCH', '/v1/admin/menu', { token, body: { items: [{ id: 'nope', enabled: false }] } })).status, 400)
    assert.equal((await call('PATCH', '/v1/admin/menu', { token, body: { items: [{ id: 'skills' }] } })).status, 400)
    assert.equal((await call('PATCH', '/v1/admin/menu', { token, body: { items: [] } })).status, 400)
  })

  /** 顺序：上移一格在界面上是"两项交换"，服务端要照这个语义收 */
  test('改顺序后，清单按新顺序下发', async () => {
    const token = await adminToken()
    const { status } = await call('PATCH', '/v1/admin/menu', {
      token,
      body: { items: [{ id: 'memory', order: 0 }, { id: 'skills', order: 1 }] },
    })
    assert.equal(status, 200)
    assert.deepEqual(ids(await call('GET', '/v1/menu', { token })), ['memory', 'skills', 'connectors', 'admin'])
  })

})

describe('GET /v1/admin/menu', () => {
  test('完整清单：隐了的、本部署没有的都在，并写清为什么没生效', async () => {
    const token = await adminToken()
    await call('PATCH', '/v1/admin/menu', { token, body: { items: [{ id: 'skills', enabled: false }] } })

    const { status, body } = await call('GET', '/v1/admin/menu', { token })
    assert.equal(status, 200)
    // 目录里每一项都在，一个都不少
    assert.deepEqual(body.items.map((item) => item.id), MENU_CATALOG.map((item) => item.id))

    const skills = body.items.find((item) => item.id === 'skills')
    assert.equal(skills.enabled, false)
    assert.equal(skills.available, true)
    assert.equal(skills.canHide, true)

    // 本部署没开的东西要标出来（而不是从清单里消失，让人以为被删了）
    const cron = body.items.find((item) => item.id === 'cron')
    assert.equal(cron.available, false)
    assert.match(cron.unavailableReason, /没有启用/)

    // 不能藏的那一项也要说出来，界面上那个开关据此置灰
    assert.equal(body.items.find((item) => item.id === 'admin').canHide, false)
  })
})

/**
 * 落库的粒度：**只写这次真的动过的项**。
 *
 * 这一条走 store 而不是 HTTP，因为要看的是"库里留下了几行"。写得比该写的多不会
 * 让人看见任何故障 —— 它的坏处是下一批人翻库时看到"八项都被某某改过"，
 * 然后去查一次根本不存在的批量改动。
 */
describe('配置怎么落库', () => {
  async function freshStore() {
    const storage = createMemoryStorage()
    return { storage, menu: createMenuStore({ storage, logger: silentLogger }) }
  }

  test('第一次关一项：库里只有那一项', async () => {
    const { storage, menu } = await freshStore()
    await menu.patch([{ id: 'skills', enabled: false }], { actor: 'admin' })

    const rows = await storage.globalMap('menu_items').all()
    assert.deepEqual(rows.map((row) => row.id), ['skills'])
    assert.equal(rows[0].enabled, false)
    assert.equal(rows[0].updatedBy, 'admin')
  })

  test('换一次顺序：只有换的那两项，其余项不留下记录', async () => {
    const { storage, menu } = await freshStore()
    await menu.patch([{ id: 'memory', order: 0 }, { id: 'skills', order: 1 }], { actor: 'admin' })

    const rows = await storage.globalMap('menu_items').all()
    assert.deepEqual(rows.map((row) => row.id).sort(), ['memory', 'skills'])
    // 交换之后整张表被重新编号，但没被点名的那些项不该因此多出一行
    assert.ok(!rows.some((row) => row.id === 'cron'))
  })

  test('恢复默认把记录整张清掉', async () => {
    const { storage, menu } = await freshStore()
    await menu.patch([{ id: 'skills', enabled: false }], { actor: 'admin' })
    assert.equal(await menu.reset({ actor: 'admin' }), 1)
    assert.deepEqual(await storage.globalMap('menu_items').all(), [])
  })
})

describe('DELETE /v1/admin/menu', () => {
  test('恢复默认：全部显示、按目录顺序', async () => {
    const token = await adminToken()
    await call('PATCH', '/v1/admin/menu', {
      token,
      body: { items: [{ id: 'skills', enabled: false }, { id: 'memory', order: 0 }] },
    })
    const { status } = await call('DELETE', '/v1/admin/menu', { token })
    assert.equal(status, 200)
    assert.deepEqual(ids(await call('GET', '/v1/menu', { token })), ['skills', 'memory', 'connectors', 'admin'])
  })
})
