import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig, validate } from '../src/config.js'
import { createRuntimeConfig } from '../src/settings/runtime-config.js'
import { createAccountRoutes } from '../src/http/routes/accounts.js'
import { genuiEnabledFor } from '../src/genui/flag.js'
import { createMailer } from '../src/mail/mailer.js'

const password = 'auth.password.enabled'
const oidc = 'auth.oidc.enabled'
const budget = 'limits.max_concurrent_runs'
const defaults = (extra = {}) => loadConfig({ cwd: '/nonexistent', deferAuthSettings: true, env: {
  AUTH_MODE: 'password', CONSOLE_USERS: 'admin:local-test-password', LLM_MODE: 'db', SANDBOX_MODE: 'none',
  DATABASE_URL: 'postgresql://u:p@localhost/ap', ...extra,
} })
const silent = { warn() {} }

function database() {
  let committed = new Map(), revision = 0n, queue = Promise.resolve()
  const stats = { loads: 0, polls: 0 }
  const db = {
    stats, fail: false, block: null,
    row: code => committed.get(code),
    external(code, value, bump = true) {
      committed = new Map(committed).set(code, { code, value })
      if (bump) revision++
    },
    systemSettingRevision: { async findUniqueOrThrow() { stats.polls++; return { version: revision } } },
    async $transaction(fn, { isolationLevel }) {
      const reader = isolationLevel === 'RepeatableRead'
      let unlock
      let rows = committed, version = revision
      if (reader) stats.loads++
      try {
        return await fn({
          async $executeRaw() {
            const previous = queue
            queue = new Promise(resolve => { unlock = resolve })
            await previous
            rows = new Map(committed)
            version = revision
          },
          systemSettingRevision: { async findUniqueOrThrow() { return { version } } },
          systemSetting: {
            async findMany() {
              if (reader && db.block) await db.block
              if (db.fail) throw new Error('test database unavailable')
              return [...rows.values()]
            },
            async upsert({ create }) { rows.set(create.code, create); version++ },
          },
        }).then(result => {
          if (!reader) { committed = rows; revision = version }
          return result
        })
      } finally { unlock?.() }
    },
  }
  return db
}

const runtime = (client, env, options = {}) => createRuntimeConfig({ client, defaults: defaults(env), logger: silent, ...options })

test('GenUI 系统设置校验并即时更新运行期快照', async () => {
  const client = database()
  const config = runtime(client, { GENUI_ENABLED: '1', GENUI_ALLOW_USERS: 'zhangsan' })
  await config.loadInitial()
  assert.equal(config.configSnapshot().genui.enabled, false)
  assert.deepEqual(config.configSnapshot().genui.allowUsers, [])

  await config.set('genui.enabled', 'true')
  assert.equal(config.configSnapshot().genui.enabled, true)
  await config.set('genui.allow_users', 'zhangsan,lisi')
  assert.deepEqual(config.configSnapshot().genui.allowUsers, ['zhangsan', 'lisi'])
  assert.deepEqual(config.listForAdmin('features').find(item => item.code === 'genui.allow_users').value, 'zhangsan,lisi')
  assert.equal(config.listForAdmin('features').find(item => item.code === 'genui.enabled').value, 'true')
  await assert.rejects(config.set('genui.allow_users', 'zhangsan,not allowed'), /格式无效/)
  assert.deepEqual(config.configSnapshot().genui.allowUsers, ['zhangsan', 'lisi'])
  await config.stop()
})

test('genuiEnabledFor follows saved settings: case-sensitive match, blank items dropped, duplicates kept', async () => {
  const client = database()
  const config = runtime(client)
  await config.loadInitial()
  const check = username => genuiEnabledFor(config.bind(), username)
  assert.equal(check('zhangsan'), false, '默认关')
  await config.set('genui.enabled', 'true')
  assert.equal(check('zhangsan'), true, '白名单空 = 所有登录用户')
  await config.set('genui.allow_users', ' zhangsan , , lisi,zhangsan ')
  assert.deepEqual(config.configSnapshot().genui.allowUsers, ['zhangsan', 'lisi', 'zhangsan'])
  assert.equal(check('zhangsan'), true)
  assert.equal(check('lisi'), true)
  assert.equal(check('Zhangsan'), false, 'username 精确匹配、区分大小写')
  assert.equal(check('wangwu'), false)
  assert.equal(check(''), false)
  await config.set('genui.allow_users', ' , ')
  assert.deepEqual(config.configSnapshot().genui.allowUsers, [])
  assert.equal(check('wangwu'), true, '全空白条目等价于空 = 不限')
  await config.set('genui.enabled', 'false')
  assert.equal(check('zhangsan'), false)
  await config.stop()
})

test('genui switches sync across replicas on refresh and keep last snapshot on failure', async () => {
  const db = database(), owner = runtime(db), replica = runtime(db)
  await owner.loadInitial(); await replica.loadInitial()
  await owner.set('genui.enabled', 'true')
  await owner.set('genui.allow_users', 'zhangsan')
  assert.equal(genuiEnabledFor(owner.bind(), 'zhangsan'), true)
  assert.equal(genuiEnabledFor(replica.bind(), 'zhangsan'), false, '未刷新的副本仍用旧快照')
  await replica.refresh()
  assert.equal(genuiEnabledFor(replica.bind(), 'zhangsan'), true)
  await owner.set('genui.enabled', 'false')
  assert.equal(genuiEnabledFor(owner.bind(), 'zhangsan'), false)
  db.fail = true
  await assert.rejects(replica.refresh())
  assert.equal(genuiEnabledFor(replica.bind(), 'zhangsan'), true, '刷新失败沿用旧快照')
  assert.equal(replica.status().stale, true)
  await owner.stop(); await replica.stop()
})

test('deprecated GENUI_* environment variables warn once and stay inert', () => {
  const warn = [], original = console.warn
  console.warn = message => warn.push(message)
  try {
    const config = loadConfig({ cwd: '/nonexistent', deferAuthSettings: true, env: {
      AUTH_MODE: 'password', CONSOLE_USERS: 'admin:local-test-password', LLM_MODE: 'db', SANDBOX_MODE: 'none',
      DATABASE_URL: 'postgresql://u:p@localhost/ap', GENUI_ENABLED: '1', GENUI_ALLOW_USERS: 'zhangsan',
    } })
    assert.equal(config.genui.enabled, false)
    assert.deepEqual(config.genui.allowUsers, [])
    assert.equal(warn.filter(line => /GENUI_ENABLED/.test(line)).length, 1)
  } finally { console.warn = original }
})
const setUpOidc = async config => {
  await config.set('auth.oidc.client_id', 'test-client')
  await config.set('auth.oidc.issuer', 'https://idp.example')
  await config.set('auth.oidc.redirect_uri', 'https://app.example/v1/auth/oidc/callback')
  await config.set(oidc, true)
}

test('competing disable and reset validate committed values; OIDC-only startup uses persisted switches', async () => {
  const db = database()
  const first = runtime(db), second = runtime(db)
  await Promise.all([first.loadInitial(), second.loadInitial()])
  await assert.rejects(first.set(oidc, true), /Client ID/)
  await setUpOidc(first)
  const results = await Promise.allSettled([first.set(password, false), second.resetToDefault(oidc)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(results.find(r => r.status === 'rejected').reason.message, /至少需要开启/)
  const onlyOidc = runtime(db, { CONSOLE_USERS: '' })
  await onlyOidc.loadInitial()
  assert.equal(onlyOidc.get(password), false)
  assert.doesNotThrow(() => validate(onlyOidc.bind()))
})

test('failed startup, precedence, typed reads and cross-field rejection', async () => {
  const db = database()
  const config = runtime(db, { MAX_CONCURRENT_RUNS: '8', MAIL_SMTP_PORT: '587' })
  db.fail = true
  await assert.rejects(config.loadInitial(), /unavailable/)
  assert.throws(() => config.get(budget), /尚未加载/)
  db.fail = false
  await config.loadInitial()
  assert.equal(config.int(budget), 8)
  assert.equal(config.meta(budget).source, 'env')
  assert.equal(config.bind().mail.secure, false)
  assert.equal(config.meta('mcp.enabled').source, 'default')
  assert.throws(() => config.get('constructor'), /未知配置项/)
  for (const [code, value, message] of [
    ['mcp.max_servers', 51, /1~50/], ['mcp.startup_wait_ms', 120001, /120000/],
    ['limits.quota_timezone', 'Mars/Base', /时区/], ['limits.body_limit_bytes', 20_000_000, /聊天请求体/],
    ['artifacts.allowed_origins', 'https://user@cdn.example', /凭据/], ['llm.retry.extra_patterns', 'a\nb', /格式/],
    ['auth.register.verify_email', true, /SMTP/], ['llm.max_tokens_field', 'unknown', /max_tokens/],
  ]) {
    await assert.rejects(config.set(code, value), message)
    assert.equal(config.status().revision, '0')
    assert.equal(db.row(code), undefined)
  }
  await config.set(budget, 3)
  assert.equal(config.bind().limits.maxConcurrentRuns, 3)
  assert.equal(config.meta(budget).source, 'db')
  await config.resetToDefault(budget)
  assert.equal(config.get(budget), 8)
  await config.set('mcp.startup_wait_ms', 0)
  assert.equal(config.bind().mcp.startupWaitMs, 0)
})

test('平台改名：数据库优先，刷新同步，验证码与默认发件人使用当前名称', async () => {
  const db = database(), writer = runtime(db, { PLATFORM_NAME: '初始名称' }), reader = runtime(db)
  await Promise.all([writer.loadInitial(), reader.loadInitial()])
  const live = writer.bind()
  assert.equal(reader.bind().platform.name, 'AgentPod')
  assert.equal(live.platform.name, '初始名称')
  const mailer = createMailer({ config: live, transport: mail => mail })
  const send = () => mailer.sendActivationCode({ to: 'u@example.com', username: 'u', code: '123456', ttlMinutes: 5 })
  const name = '新平台 <A> & "B"'
  await writer.set('platform.name', name)
  assert.equal(live.mail.fromName, name)
  const mail = await send()
  assert.equal(mail.subject, `${name} 注册验证码：123456`)
  assert.ok(mail.text.includes(name))
  assert.ok(mail.html.includes('新平台 &lt;A&gt; &amp; &quot;B&quot;'))
  await reader.refresh()
  assert.equal(reader.bind().platform.name, name)
  for (const value of ['', '   ', 'A\r\nB', '长'.repeat(65)]) await assert.rejects(writer.set('platform.name', value), /platform.name/)
  await assert.rejects(writer.set('mail.from_name', 'A\nB'), /mail.from_name/)
  assert.equal(live.platform.name, name)
  await writer.set('mail.from_name', '独立发件人')
  await writer.set('platform.name', '第二次改名')
  assert.equal(live.mail.fromName, '独立发件人')
  assert.match((await send()).subject, /^第二次改名 /)
  await writer.resetToDefault('mail.from_name')
  assert.equal(live.mail.fromName, '第二次改名')
  await writer.resetToDefault('platform.name')
  assert.equal(live.mail.fromName, '初始名称')
})

test('SMTP secrets are masked, encrypted, unchanged by empty save and cleared without falling back', async () => {
  const db = database()
  const config = runtime(db, { MAIL_SMTP_PASS: 'environment-password' })
  await config.loadInitial()
  assert.equal(config.get('mail.pass'), 'environment-password')
  assert.equal(config.meta('mail.pass').source, 'env')
  await assert.rejects(config.set('mail.pass', 'new-test-password'), /LLM_CONFIG_SECRET/)
  const encrypted = runtime(db, { MAIL_SMTP_PASS: 'environment-password', LLM_CONFIG_SECRET: 'test-key' })
  await encrypted.loadInitial()
  await encrypted.set('mail.pass', 'new-test-password')
  assert.match(db.row('mail.pass').value, /^gcm1:/)
  assert.equal(db.row('mail.pass').defaultValue, '')
  assert.match(encrypted.listForAdmin('mail').find(item => item.code === 'mail.pass').value, /•/)
  await encrypted.set('mail.pass', '')
  assert.equal(encrypted.bind().mail.pass, 'new-test-password')
  await encrypted.clear('mail.pass')
  await config.refresh()
  assert.equal(config.get('mail.pass'), '')
  assert.equal(config.meta('mail.pass').source, 'db')
})

test('refresh is single-flight, readers retain the old immutable snapshot, and a late read cannot overwrite a committed write', async () => {
  const db = database(), config = runtime(db)
  await config.loadInitial()
  const live = config.bind(), before = config.snapshot()
  let release
  db.block = new Promise(resolve => { release = resolve })
  const pending = config.refresh()
  assert.equal(config.refresh(), pending)
  assert.equal(live.limits.maxConcurrentRuns, 8)
  assert.equal(config.snapshot(), before)
  assert.throws(() => { live.artifacts.allowedOrigins.push('https://cdn.example') }, TypeError)
  await config.set(budget, 4)
  db.block = null
  release()
  await pending
  assert.equal(live.limits.maxConcurrentRuns, 4)
  assert.equal(db.stats.loads, 2)
  db.fail = true
  await assert.rejects(config.refresh(), /unavailable/)
  assert.equal(config.get(budget), 4)
  assert.equal(config.status().stale, true)
  db.fail = false
  await config.refresh()
  assert.equal(config.status().stale, false)
})

test('one revision check propagates changes and the five-minute TTL reloads without a revision change', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
  const db = database(), config = runtime(db)
  const idle = () => new Promise(resolve => setImmediate(resolve))
  await config.loadInitial()
  config.subscribe(() => { throw new Error('bad subscriber') })
  const observed = []
  config.subscribe(({ current }) => observed.push(current.values[budget]))
  config.start()
  t.after(() => config.stop())
  db.external(budget, '5')
  t.mock.timers.tick(5000)
  await idle()
  assert.equal(config.get(budget), 5)
  assert.equal(db.stats.polls, 1)
  db.external(budget, '6', false)
  t.mock.timers.tick(299999)
  await idle()
  assert.equal(config.get(budget), 5)
  t.mock.timers.tick(1)
  await idle()
  assert.equal(config.get(budget), 6)
  assert.deepEqual(observed, [5, 6])
})

test('settings API authorizes, masks, refreshes and audits without including input values', async () => {
  const db = database(), config = runtime(db, { LLM_CONFIG_SECRET: 'test-key' })
  await config.loadInitial()
  const events = [], sent = []
  const handle = createAccountRoutes({ config: config.bind(), settings: config, users: { get: async name => ({ role: name }) },
    audit: { append: event => events.push(event) }, mailer: { enabled: true, send: async mail => sent.push(mail) } })
  const call = (path, method, body, username = 'admin') => handle({
    url: new URL(path, 'http://localhost'), req: { method }, subject: { username },
    readJsonBody: async () => body, sendJson: (_res, status, data) => ({ status, data }),
  })
  const endpoint = '/v1/admin/settings'
  const genuiBefore = { 'genui.enabled': config.get('genui.enabled'), 'genui.allow_users': config.get('genui.allow_users') }
  for (const [code, value] of [['genui.enabled', 'true'], ['genui.allow_users', 'zhangsan']]) {
    await assert.rejects(call(endpoint, 'POST', { code, value }, 'user'), { status: 403 })
    assert.deepEqual(config.get(code), genuiBefore[code])
  }
  assert.equal(config.get('platform.name'), 'AgentPod')
  for (const [suffix, method] of [['', 'GET'], ['', 'POST'], ['/refresh', 'POST'], ['/test-email', 'POST']]) {
    await assert.rejects(call(endpoint + suffix, method, {}, 'user'), { status: 403 })
  }
  const set = await call(endpoint, 'POST', { code: 'mail.pass', value: 'new-test-password' })
  assert.match(set.data.items.find(item => item.code === 'mail.pass').value, /•/)
  assert.equal(set.data.meta.revision, '1')
  await call(endpoint, 'POST', { code: 'platform.name', value: '中文名' })
  db.external(budget, '2')
  assert.equal((await call(endpoint + '/refresh', 'POST')).data.meta.revision, '3')
  assert.equal(config.get(budget), 2)
  db.fail = true
  const failure = await call(endpoint + '/refresh', 'POST')
  assert.equal(failure.status, 503)
  assert.equal(failure.data.meta.stale, true)
  assert.equal(config.get(budget), 2)
  assert.equal((await call(endpoint + '/test-email', 'POST', { to: 'test@example.com' })).status, 200)
  assert.deepEqual(sent, [{ to: 'test@example.com', subject: '中文名 测试邮件', text: '如果你收到了这封邮件，中文名 的 SMTP 配置可用。' }])
  db.fail = false
  assert.equal((await call(endpoint, 'POST', { code: 'genui.enabled', value: 'true' })).status, 200)
  assert.equal(config.get('genui.enabled'), true)
  assert.equal((await call(endpoint, 'POST', { code: 'genui.allow_users', value: 'zhangsan' })).status, 200)
  assert.deepEqual(config.get('genui.allow_users'), ['zhangsan'])
  assert.equal(genuiEnabledFor(config.bind(), 'zhangsan'), true)
  assert.deepEqual(events.map(event => event.action), ['admin.settings.write', 'admin.settings.write', 'admin.settings.refresh', 'admin.settings.refresh', 'admin.settings.test_email', 'admin.settings.write', 'admin.settings.write'])
  assert.doesNotMatch(JSON.stringify({ events, response: set.data }), /new-test-password/)
})
