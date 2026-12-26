/**
 * 管理审计：**谁的什么东西被改成了什么**（操作台账）与**任务跑成什么样**（任务运行）。
 *
 * ── 这一组测什么、为什么不去直接调 store ────────────────────────────────
 *
 * 用户可见的回归有三类，只有真的走一遍才会露出来：
 *
 *   1. **变更没有记录** —— store 改了但审计没写。只有"经由 HTTP 改一次、再去查接口
 *      能查到"才证明得了；直接断言 store 会把这条链断在最容易出问题的一截上。
 *   2. **不该记的记了 / 该记的没记** —— 值没变的一次 PATCH、失败的变更、
 *      批量操作是不是逐对象。这些正是"看着对、其实差一点"的地方。
 *   3. **越权与泄漏** —— 非管理员能不能查、口令片段 / 令牌有没有跟着错误信息落库。
 *
 * 存储替身：`ap_admin_audit_operation` 与 `ap_cloud_task_run` 是 Prisma 模型，
 * 而仓库的内存替身（test/helpers/memory-storage.js）只实现了 KV 那几张表。
 * 所以这里用一个**只实现被用到那几个方法**的假 client —— 与 run-diagnostics.test.js
 * 同一个做法，且 where 的求值逻辑集中在下面一处，不各测各的。
 */
import { test, describe, beforeEach, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createServer } from '../src/http/server.js'
import { createIdentityResolver } from '../src/identity/index.js'
import { createUserStore } from '../src/identity/user-store.js'
import { createGroupStore } from '../src/identity/group-store.js'
import { createAdminAuditStore } from '../src/audit/operations.js'
import { createTaskRunAuditStore } from '../src/audit/task-runs.js'
import { createAuditStore } from '../src/audit/store.js'
import { createRunDiagnostics } from '../src/telemetry/run-diagnostics.js'
import { createCronStore } from '../src/cron/store.js'
import { createCronCredentialVault } from '../src/cron/credentials.js'
import { createScheduler } from '../src/cron/scheduler.js'
import { createRunService } from '../src/agent/run-service.js'
import { createMemorySessionStore } from './helpers/memory-session-store.js'
import { buildModel } from '../src/models/model-factory.js'
import { registerFauxProvider, fauxAssistantMessage } from '@earendil-works/pi-ai/compat'
import { redactText, sanitizeFields, REASON_MAX } from '../src/audit/sanitize.js'
import { normalizePage } from '../src/audit/query.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent } }

/* ────────────────────────── 假 Prisma client ────────────────────────── */

/** 取值：支持 `{ contains, mode }` / `{ in }` / `{ not }`，其余按相等 */
function matches(value, condition) {
  if (condition === null || condition === undefined) return value === condition
  if (condition instanceof Date) return value instanceof Date && value.getTime() === condition.getTime()
  if (typeof condition !== 'object') return value === condition
  if (Array.isArray(condition)) return condition.includes(value)
  if ('contains' in condition) {
    const hay = String(value ?? '')
    const needle = String(condition.contains ?? '')
    return condition.mode === 'insensitive'
      ? hay.toLowerCase().includes(needle.toLowerCase())
      : hay.includes(needle)
  }
  if ('in' in condition) return condition.in.includes(value)
  if ('not' in condition) return !matches(value, condition.not)
  if ('gte' in condition || 'lte' in condition || 'gt' in condition || 'lt' in condition) {
    if (value === null || value === undefined) return false
    const at = value instanceof Date ? value.getTime() : value
    if ('gte' in condition && at < (condition.gte instanceof Date ? condition.gte.getTime() : condition.gte)) return false
    if ('lte' in condition && at > (condition.lte instanceof Date ? condition.lte.getTime() : condition.lte)) return false
    if ('gt' in condition && !(at > (condition.gt instanceof Date ? condition.gt.getTime() : condition.gt))) return false
    if ('lt' in condition && !(at < (condition.lt instanceof Date ? condition.lt.getTime() : condition.lt))) return false
    return true
  }
  return false
}

function rowMatches(row, where = {}) {
  for (const [key, condition] of Object.entries(where)) {
    if (key === 'OR') {
      if (!condition.some((clause) => rowMatches(row, clause))) return false
      continue
    }
    if (key === 'AND') {
      if (!condition.every((clause) => rowMatches(row, clause))) return false
      continue
    }
    if (key === 'NOT') {
      if (rowMatches(row, condition)) return false
      continue
    }
    if (!matches(row[key], condition)) return false
  }
  return true
}

function sortRows(rows, orderBy) {
  const rules = Array.isArray(orderBy) ? orderBy : [orderBy]
  return [...rows].sort((a, b) => {
    for (const rule of rules) {
      const [key, direction] = Object.entries(rule)[0]
      const left = a[key], right = b[key]
      const l = left instanceof Date ? left.getTime() : left
      const r = right instanceof Date ? right.getTime() : right
      if (l === r) continue
      const order = l < r ? -1 : 1
      return direction === 'desc' ? -order : order
    }
    return 0
  })
}

/**
 * 只实现审计用到的两套方法。id 是自增 BigInt —— 与真表的 BIGSERIAL 一致，
 * 于是"BigInt 不能进 JSON"这类问题在这里也会露出来。
 */
function createAuditClient({ clock = () => new Date() } = {}) {
  let nextId = 1n
  const audit = []
  const runs = []

  const model = (rows) => ({
    async create({ data }) {
      const row = { id: nextId++, createdAt: clock(), ...data }
      rows.push(row)
      return row
    },
    async findUnique({ where }) {
      return rows.find((row) => rowMatches(row, where)) || null
    },
    async findMany({ where = {}, orderBy = { id: 'desc' }, skip = 0, take = rows.length } = {}) {
      return sortRows(rows.filter((row) => rowMatches(row, where)), orderBy).slice(skip, skip + take)
    },
    async count({ where = {} } = {}) {
      return rows.filter((row) => rowMatches(row, where)).length
    },
  })

  return {
    auditEvents: audit,
    runs,
    client: {
      adminAuditOperation: model(audit),
      auditEvent: model(audit),
      cloudTaskRun: {
        ...model(runs),
        /** runId 是主键：诊断层用它 update，这里跟着按主键找 */
        async update({ where, data }) {
          const row = runs.find((item) => item.runId === where.runId)
          if (!row) throw new Error('run 不存在')
          Object.assign(row, data)
          return row
        },
      },
    },
  }
}

/** 造一条运行主表的行。字段名与 Prisma 模型一致（camelCase） */
function runRow(over = {}) {
  return {
    runId: 'run_1',
    username: 'zhangsan',
    sessionKey: 'main',
    source: 'cron',
    status: 'ok',
    startedAt: new Date('2026-12-14T08:00:00.000Z'),
    endedAt: new Date('2026-12-14T08:00:05.000Z'),
    errorCode: null,
    errorMessage: null,
    traceId: null,
    taskType: 'scheduled',
    taskId: 'c_1',
    taskName: '每日汇总',
    triggeredBy: 'schedule',
    ...over,
  }
}

/* ────────────────────────── 变更写入点 ────────────────────────── */

const accountConfig = (over = {}) => ({
  auth: { mode: 'dev', password: { users: '', sessionTtlHours: 24, sessionSecret: 's' } },
  cron: { enabled: false, scheduler: false },
  limits: { bodyLimitBytes: 65536, maxConcurrentRuns: 8, maxRunsPerUser: 2 },
  llm: { mode: 'faux' },
  sandbox: { mode: 'none' },
  ...over,
})

describe('账号与分组的变更写入审计', () => {
  let storage
  let audit
  let users
  let groups

  beforeEach(async () => {
    storage = createMemoryStorage()
    audit = createAdminAuditStore({ client: createAuditClient().client, logger: silent })
    groups = createGroupStore({ storage, logger: silent, audit })
    users = createUserStore({ config: accountConfig(), storage, groups, logger: silent, audit })
    await users.create({ username: 'admin', password: 'admin-pass', role: 'admin' })
    await users.create({ username: 'zhangsan', password: 'zhangsan-pass', role: 'user' })
  })

  const actor = { id: 'admin', name: '管理员' }

  test('角色变更记下改前改后，且只有真的变了才记', async () => {
    const before = await audit.page({})
    await users.setRole({ username: 'zhangsan', role: 'user', actor })
    assert.equal((await audit.page({})).total, before.total, '值没变不该记一笔')

    await users.setRole({ username: 'zhangsan', role: 'admin', actor })
    const page = await audit.page({})
    assert.equal(page.total, 1)
    const item = page.rows[0]
    assert.equal(item.operatorId, 'admin')
    assert.equal(item.objectType, 'account_role')
    assert.equal(item.objectId, 'zhangsan')
    assert.equal(item.action, 'role_change')
    assert.equal(item.result, 'success')
    const detail = await audit.get(item.id)
    assert.deepEqual(detail.before, { role: 'user' })
    assert.deepEqual(detail.after, { role: 'admin' })
  })

  test('禁用与启用各是一条，动作分得开', async () => {
    await users.setDisabled({ username: 'zhangsan', disabled: true, actor })
    await users.setDisabled({ username: 'zhangsan', disabled: false, actor })
    const { rows } = await audit.page({})
    assert.deepEqual(rows.map((row) => row.action).sort(), ['disable', 'enable'])
    for (const row of rows) assert.equal(row.objectType, 'account_status')
    assert.equal((await audit.get(rows.find((row) => row.action === 'enable').id)).before.disabled, true)
  })

  test('对象不存在时变更失败，什么都不写', async () => {
    assert.equal(await users.setRole({ username: 'nobody', role: 'admin', actor }), null)
    assert.equal(await users.setDisabled({ username: 'nobody', disabled: true, actor }), null)
    assert.equal((await audit.page({})).total, 0)
  })

  test('缺操作者不写 —— 一条认不出是谁改的记录没有意义', async () => {
    await users.setRole({ username: 'zhangsan', role: 'admin' })
    assert.equal((await audit.page({})).total, 0)
  })

  test('改分组记下分组 id 与名字快照', async () => {
    const group = await groups.create({ name: '研发组' })
    await users.setGroup({
      username: 'zhangsan', groupId: group.id, actor, toGroupName: group.name,
    })
    const item = (await audit.page({ objectType: 'account_group' })).rows[0]
    assert.equal(item.action, 'group_change')
    assert.equal(item.objectId, 'zhangsan')
    const detail = await audit.get(item.id)
    assert.deepEqual(detail.before, { groupId: '', groupName: '' })
    assert.deepEqual(detail.after, { groupId: group.id, groupName: '研发组' })
  })

  test('删分组把一批人退回无分组时，逐对象各记一条', async () => {
    const group = await groups.create({ name: '研发组' })
    const created = []
    for (const name of ['bob', 'carol']) {
      created.push(await users.create({ username: name, password: 'password-123', groupId: group.id }))
    }
    const cleared = await users.clearGroup(group.id, { actor, groupName: group.name })
    assert.equal(cleared, 2)
    const { rows } = await audit.page({ objectType: 'account_group' })
    // **一条汇总记录不够**：张三、李四各自都该有一条"被移出研发组"
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.map((row) => row.objectId).sort(), created.map((user) => user.username).sort())
    const detail = await audit.get(rows[0].id)
    assert.equal(detail.before.groupId, group.id)
    assert.equal(detail.before.groupName, '研发组')
    assert.equal(detail.after.groupId, '')
  })

  test('额度变更逐字段记录，没变的不记', async () => {
    const group = await groups.create({ name: '研发组', tokenQuota: 100, dailyTokenQuota: 10 })
    await groups.update(group.id, { tokenQuota: 100, dailyTokenQuota: 50 }, { actor })
    const { rows } = await audit.page({ objectType: 'group_quota' })
    assert.equal(rows.length, 1, '只改了每日额度')
    assert.equal(rows[0].action, 'quota_change')
    assert.equal(rows[0].objectName, '研发组')
    const detail = await audit.get(rows[0].id)
    assert.deepEqual(detail.before, { dailyTokenQuota: 10 })
    assert.deepEqual(detail.after, { dailyTokenQuota: 50 })

    await groups.update(group.id, { dailyTokenQuota: 50 }, { actor })
    assert.equal((await audit.page({ objectType: 'group_quota' })).total, 1, '改成同一个值不是一次变更')
  })

  /**
   * 审计是另一张表里的一份副本 —— 口令派生结果、令牌抄进来就是把"能改"变成"能登录"。
   */
  test('敏感字段与令牌片段不落库', async () => {
    const fields = sanitizeFields({ role: 'user', password: 'p@ss', passwordHash: 'abc', salt: 'zz', token: 't', nested: { a: 1 } })
    assert.deepEqual(fields, { role: 'user' })
    assert.equal(sanitizeFields({}), null)
    assert.equal(sanitizeFields(null), null)

    assert.equal(redactText('Authorization: Bearer abcdefghijklmnop'), 'Authorization: ***')
    assert.equal(redactText('key sk-abcdefgh12345678 leaked'), 'key *** leaked')
    assert.equal(redactText('token=abcdef123456'), 'token=***')
    /**
     * 中文标点紧贴在密钥后面。早一版用 `\S+` 收尾，会把右括号一起吃掉，
     * 于是脱敏之后那句原因读起来是 `Authorization: ***` 后面少了一半 ——
     * 脱敏不该破坏句子的其余部分。
     */
    assert.equal(
      redactText('网关 502（Authorization: Bearer tok_live_secret）与后续文字'),
      '网关 502（Authorization: ***）与后续文字',
    )

    const long = 'x'.repeat(REASON_MAX + 50)
    const out = redactText(long)
    assert.equal(out.length, REASON_MAX)
    assert.ok(out.endsWith('…'))
  })
})

/* ────────────────────────── 任务运行 ────────────────────────── */

describe('任务运行审计', () => {
  let fake
  let taskRuns

  beforeEach(() => {
    fake = createAuditClient()
    taskRuns = createTaskRunAuditStore({ client: fake.client })
    fake.runs.push(
      runRow(),
      runRow({
        runId: 'run_failed',
        status: 'error',
        errorCode: 'UPSTREAM',
        errorMessage: '模型网关 502（Authorization: Bearer secret-token-value）',
        taskId: 'c_2',
        taskName: '每小时巡检',
        triggeredBy: 'zhangsan',
        startedAt: new Date('2026-12-14T09:00:00.000Z'),
        endedAt: new Date('2026-12-14T09:00:02.500Z'),
      }),
      // 普通对话：没有 task_type，不该出现在任务运行里
      runRow({ runId: 'run_chat', source: 'web', taskType: null, taskId: null, taskName: null, triggeredBy: null }),
      // 还在跑：没有"结果"可审计
      runRow({ runId: 'run_running', status: 'running', endedAt: null, taskId: 'c_3' }),
    )
  })

  const list = (query) => taskRuns.page({ page: { skip: 0, take: 20, page: 1, pageSize: 20 }, ...query })

  test('只列任务运行，普通对话与还在跑的不出现', async () => {
    const { rows, total } = await list({})
    assert.equal(total, 2)
    assert.deepEqual(rows.map((row) => row.runId).sort(), ['run_1', 'run_failed'])
  })

  test('失败带可读原因并脱敏；成功的 reason 是空串', async () => {
    const { rows } = await list({})
    const failed = rows.find((row) => row.runId === 'run_failed')
    const ok = rows.find((row) => row.runId === 'run_1')
    assert.equal(failed.status, 'failed')
    assert.match(failed.reason, /模型网关 502/)
    assert.ok(!failed.reason.includes('secret-token-value'), '令牌不能跟着错误信息出去')
    assert.equal(ok.status, 'success')
    assert.equal(ok.reason, '')
    assert.equal(ok.durationMs, 5000)
    assert.equal(failed.durationMs, 2500)
  })

  test('筛选：taskId / taskType / status / operator / 时间范围', async () => {
    assert.deepEqual((await list({ taskId: 'c_2' })).rows.map((row) => row.runId), ['run_failed'])
    assert.equal((await list({ taskType: 'scheduled' })).total, 2)
    assert.equal((await list({ taskType: 'cloud' })).total, 0)
    assert.deepEqual((await list({ status: 'failed' })).rows.map((row) => row.runId), ['run_failed'])
    assert.deepEqual((await list({ status: 'success' })).rows.map((row) => row.runId), ['run_1'])
    // operator 匹配触发者，也匹配任务的主人
    assert.deepEqual((await list({ operator: 'zhangsan' })).rows.map((row) => row.runId).sort(), ['run_1', 'run_failed'])
    assert.deepEqual((await list({ operator: 'schedule' })).rows.map((row) => row.runId), ['run_1'])

    const ranged = await list({ start: new Date('2026-12-14T08:30:00.000Z'), end: new Date('2026-12-14T09:30:00.000Z') })
    assert.deepEqual(ranged.rows.map((row) => row.runId), ['run_failed'])
  })

  test('详情带错误码与 trace，列表不带', async () => {
    fake.runs[1].traceId = 'trace-1'
    const detail = await taskRuns.get('run_failed')
    assert.equal(detail.errorCode, 'UPSTREAM')
    assert.equal(detail.traceId, 'trace-1')
    // 详情 = 列表字段 + errorCode + traceId，不重复回一份 errorMessage
    assert.equal(detail.errorMessage, undefined)
    assert.match(detail.reason, /模型网关 502/)
    assert.ok(!detail.reason.includes('secret-token-value'))
    const item = (await list({})).rows.find((row) => row.runId === 'run_failed')
    assert.equal(item.errorCode, undefined)
    assert.equal(await taskRuns.get('run_chat'), null, '普通对话不是任务运行')
    assert.equal(await taskRuns.get('nope'), null)
  })

  test('告警口：定时触发没有"人"，要写明是定时触发', async () => {
    const rows = (await list({})).rows
    assert.equal(rows.find((row) => row.runId === 'run_1').operatorName, '定时触发')
    assert.equal(rows.find((row) => row.runId === 'run_failed').operatorName, 'zhangsan')
  })
})

describe('运行主表写入失败原因', () => {
  test('失败时落脱敏后的原因，成功时不留', async () => {
    const fake = createAuditClient()
    const diagnostics = createRunDiagnostics(fake.client, silent)
    fake.runs.push(runRow({ runId: 'run_a', status: 'running', endedAt: null, errorCode: null }))
    await diagnostics.start({ runId: 'run_a', username: 'zhangsan', sessionKey: 'main', source: 'cron', taskType: 'scheduled', taskId: 'c_1', taskName: '每日汇总', triggeredBy: 'schedule', startedAt: new Date() })
    await diagnostics.finish('run_a', 'UPSTREAM', '网关失败（Bearer abcdefghijkl）')
    const row = fake.runs.find((item) => item.runId === 'run_a')
    assert.equal(row.status, 'error')
    assert.equal(row.errorCode, 'UPSTREAM')
    assert.match(row.errorMessage, /网关失败/)
    assert.ok(!row.errorMessage.includes('abcdefghijkl'))
    assert.equal(row.taskType, 'scheduled')
    assert.equal(row.taskId, 'c_1')

    fake.runs.push(runRow({ runId: 'run_b', status: 'running', endedAt: null }))
    await diagnostics.finish('run_b', null, '')
    assert.equal(fake.runs.find((item) => item.runId === 'run_b').errorMessage, null)
  })
})

/* ────────────────────────── 定时任务的两类失败 ────────────────────────── */

/**
 * 「到点触发但没跑起来」也算一次失败运行。
 *
 * 这一类失败比模型报错更隐蔽：任务根本没被交给 runService，于是运行主表里
 * 一行都没有 —— 审计页上"这条任务从没跑过"与"它每天到点都失败"长得一模一样。
 */
describe('定时任务缺凭据的失败运行', () => {
  let storage
  let crons
  let diagnostics
  let taskRuns
  let fake

  const config = (llmMode) => ({
    dataDir: '/tmp/audit-cron',
    cron: { enabled: true, credentialMode: 'none' },
    llm: { mode: llmMode },
  })

  beforeEach(() => {
    storage = createMemoryStorage()
    fake = createAuditClient()
    crons = createCronStore({ storage, config: config('platform'), logger: silent })
    diagnostics = createRunDiagnostics(fake.client, silent)
    taskRuns = createTaskRunAuditStore({ client: fake.client })
  })

  function schedulerFor(llmMode) {
    return createScheduler({
      config: config(llmMode),
      logger: silent,
      crons,
      vault: createCronCredentialVault({ storage, config: config(llmMode), logger: silent }),
      runService: { async execute() { throw new Error('不该走到这里：没有凭据就别开 run') } },
      diagnostics,
    })
  }

  const list = (query) => taskRuns.page({ page: normalizePage({}), ...query })

  test('到点触发失败后，task-runs 能按 taskId 查到一条 failed', async () => {
    const cron = await crons.create({
      username: 'zhangsan', title: '每日汇总', task: '汇总', schedule: { cron: '* * * * *', timezone: 'Asia/Shanghai' },
    })
    await schedulerFor('platform').tick(Date.now() + 10 * 60 * 1000)

    const { rows, total } = await list({ taskId: cron.id })
    assert.equal(total, 1, '一次触发就是一次运行，哪怕它没跑起来')
    const run = rows[0]
    assert.equal(run.status, 'failed')
    assert.equal(run.taskId, cron.id)
    assert.equal(run.taskName, '每日汇总')
    assert.equal(run.taskType, 'scheduled')
    assert.equal(run.triggeredBy, 'schedule')
    // 原因要能让用户自己动手修，而不是一句"失败"
    assert.match(run.reason, /CRON_CREDENTIAL_MODE/)
    assert.ok(run.startedAt, '要有开始时间，否则审计页上它连"什么时候"都答不出')

    const detail = await taskRuns.get(run.id)
    assert.equal(detail.errorCode, 'NEEDS_REAUTH')
  })

  test('「立即执行」触发时记成是谁点的，且同样留痕', async () => {
    const cron = await crons.create({
      username: 'zhangsan', title: '手动试跑', task: '汇总', schedule: { cron: '* * * * *', timezone: 'Asia/Shanghai' },
    })
    const outcome = await schedulerFor('platform').runNow({ username: 'zhangsan', id: cron.id })
    assert.equal(outcome.status, 'needs_reauth')

    const { rows } = await list({ taskId: cron.id })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].triggeredBy, 'zhangsan')
    assert.equal(rows[0].operatorName, 'zhangsan')
  })

  test('有凭据（或不需要凭据）时不写这类失败行；fireLog 照旧', async () => {
    const cron = await crons.create({
      username: 'zhangsan', title: 'x', task: 'x', schedule: { cron: '* * * * *', timezone: 'Asia/Shanghai' },
    })
    // faux 模式不需要用户凭据 → 不会走 needs_reauth 那条分支（runService 会真的被调）
    const scheduler = createScheduler({
      config: config('faux'),
      logger: silent,
      crons,
      vault: createCronCredentialVault({ storage, config: config('faux'), logger: silent }),
      runService: { async execute() { return { runId: 'r1', durationMs: 3, finalText: 'ok' } } },
      diagnostics,
    })
    await scheduler.tick(Date.now() + 10 * 60 * 1000)
    assert.equal((await list({ taskId: cron.id })).total, 0)
    const stored = await crons.get({ username: 'zhangsan', id: cron.id })
    assert.equal(stored.fireLog.at(-1).status, 'ok')
  })
})

/**
 * 模型/网关出错时 pi **不抛异常**，只是结束一条 `stopReason: 'error'` 的消息。
 * 于是这一轮在 run-service 眼里是"正常返回"，失败只体现在 errorCode 上 ——
 * 原因必须跟着 `text_end.errorMessage` 一起留下来，否则审计页上只有三个字母。
 */
describe('MODEL_ERROR 的失败原因', () => {
  let faux
  let model
  let fake
  let diagnostics
  let runService

  before(() => {
    faux = registerFauxProvider({
      api: 'openai-completions',
      provider: 'ap-gateway',
      models: [{ id: 'test-model', name: 'test', contextWindow: 100000, maxTokens: 2048 }],
      tokensPerSecond: 100000,
    })
    model = buildModel({ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' })
    model.provider = faux.getModel().provider
    model.api = faux.getModel().api
  })
  after(() => faux?.unregister())

  beforeEach(() => {
    fake = createAuditClient()
    diagnostics = createRunDiagnostics(fake.client, silent)
    runService = createRunService({
      config: {
        dataDir: '/tmp/audit-model-error',
        memory: { enabled: false, capture: false },
        projects: { enabled: false },
        agents: { enabled: false },
        cron: { enabled: false },
        limits: { maxConcurrentRuns: 8, maxRunsPerUser: 2, runTimeoutMs: 30000 },
        skills: { dirs: [], libsDir: '' },
        sandbox: { mode: 'none' },
        llm: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 1, extraPatterns: [] } },
      },
      logger: silent,
      store: createMemorySessionStore(),
      sandbox: null,
      broker: {
        getLlmAccess: async () => ({ models: [{ model: 'test-model', server: faux.getModel().baseUrl, key: 'k' }], apiKey: 'k' }),
      },
      metrics: { recordRun() {} },
      diagnostics,
    })
  })

  test('带 errorMessage 的异常 text_end 收尾后，errorCode 与原因都在，且已脱敏', async () => {
    const responder = (context) => {
      faux.appendResponses([responder])
      // 起标题那次要正常结束，否则整轮的 modelError 会被它污染
      if (!context.messages.some((m) => m.role === 'user')) return fauxAssistantMessage('标题')
      return fauxAssistantMessage('', {
        stopReason: 'error',
        errorMessage: '502 网关炸了（Authorization: Bearer tok_live_secret）',
      })
    }
    faux.setResponses([responder])

    await runService.execute({
      subject: { username: 'zhangsan', credential: '' },
      sessionKey: 'main',
      prompt: '你好',
      source: 'web',
    })

    const run = fake.runs.at(-1)
    assert.equal(run.status, 'error')
    assert.equal(run.errorCode, 'MODEL_ERROR')
    assert.match(run.errorMessage, /502 网关炸了/)
    assert.ok(!run.errorMessage.includes('tok_live_secret'), '网关原文里的令牌不能跟着落库')
    // 普通对话不是任务运行，不该被审计页的任务运行列表捞到
    assert.equal(run.taskType, undefined)
  })
})

/* ────────────────────────── HTTP 接口 ────────────────────────── */

describe('审计接口', () => {
  let app
  let base
  let fake
  let operations
  let systemAudit

  const roles = { admin: 'admin', zhangsan: 'user' }
  const profiles = {
    admin: { username: 'admin', nickname: '管理员', role: 'admin' },
    zhangsan: { username: 'zhangsan', fullName: '张三', role: 'user' },
    lisi: { username: 'lisi', nickname: '新李四', role: 'user' },
  }
  const users = {
    async get(username) {
      return profiles[username] ? { ...profiles[username], role: roles[username] || profiles[username].role } : null
    },
    async getMany(usernames) {
      return usernames.map(username => (
        profiles[username] ? { ...profiles[username], role: roles[username] || profiles[username].role } : null
      )).filter(Boolean)
    },
    async page({ search = '' } = {}) {
      const keyword = String(search || '').trim().toLowerCase()
      const items = Object.values(profiles).filter(profile => !keyword
        || [profile.username, profile.nickname, profile.fullName].some(value => (
          String(value || '').toLowerCase().includes(keyword)
        )))
      return { items, hasMore: false, nextCursor: '' }
    },
  }

  beforeEach(async () => {
    /**
     * 上一条用例的服务**必须在这里关掉**：每条都新建一个监听端口，
     * 只靠 after() 收尾的话，前 5 条的服务会一直挂着 —— 表现不是报错，
     * 而是整套用例跑完却不出结果（CI 上是"超时"）。
     */
    if (app) await app.close({ timeoutMs: 200 })
    fake = createAuditClient()
    operations = createAdminAuditStore({ client: fake.client, logger: silent })
    const taskRuns = createTaskRunAuditStore({ client: fake.client })
    systemAudit = createAuditStore({ client: fake.client })
    const config = accountConfig()
    app = createServer({
      config,
      logger: silent,
      identity: createIdentityResolver({ config, logger: silent, users: null }),
      users,
      audit: systemAudit,
      auditOperations: operations,
      auditTaskRuns: taskRuns,
      // close() 要读它判断"还有没有 run 在跑"；不传会在停机时抛，而不是安静关掉
      runService: {
        snapshot: () => ({ activeRuns: 0, budget: 8, perUserLimit: 2, users: [] }),
        listSkills: () => [],
        abort: () => ({ ok: true }),
      },
    })
    await app.listen(0)
    base = `http://127.0.0.1:${app.server.address().port}`
  })

  /**
   * 不关掉监听的话，node --test 会一直等这个句柄 —— 整套用例跑完却不出结果，
   * 而 CI 上表现为"超时"，不是"有一条红了"。与 accounts-api.test.js 同一个收尾。
   */
  after(async () => {
    if (app) await app.close({ timeoutMs: 500 })
  })

  async function call(method, path, { as = 'admin' } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: as ? { 'x-username': as } : {},
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : null }
  }

  const seed = () => Promise.all([
    operations.record({ operatorId: 'admin', operatorName: '管理员', objectType: 'account_role', objectId: 'zhangsan', objectName: 'zhangsan', action: 'role_change', before: { role: 'user' }, after: { role: 'admin' } }),
    operations.record({ operatorId: 'admin', operatorName: '管理员', objectType: 'group_quota', objectId: 'grp_1', objectName: '研发组', action: 'quota_change', before: { tokenQuota: 0 }, after: { tokenQuota: 100 } }),
    operations.record({ operatorId: 'lisi', operatorName: '李四', objectType: 'account_status', objectId: 'wangwu', objectName: 'wangwu', action: 'disable', before: { disabled: false }, after: { disabled: true } }),
  ])

  test('匿名 401、非管理员 403，管理员才看得到', async () => {
    await seed()
    assert.equal((await call('GET', '/v1/admin/audit/operations', { as: null })).status, 401)
    assert.equal((await call('GET', '/v1/admin/audit/operations', { as: 'zhangsan' })).status, 403)
    assert.equal((await call('GET', '/v1/admin/audit/task-runs', { as: 'zhangsan' })).status, 403)
    const { status, body } = await call('GET', '/v1/admin/audit/operations')
    assert.equal(status, 200)
    // requestId 是 server.js 给每个响应统一加的，不算契约字段
    for (const key of ['items', 'page', 'pageSize', 'total']) assert.ok(key in body, `缺 ${key}`)
    assert.equal(body.total, 3)
  })

  test('列表不带 before/after，详情带', async () => {
    await seed()
    const { body } = await call('GET', '/v1/admin/audit/operations?objectType=account_role')
    const item = body.items[0]
    assert.equal(item.operatorId, 'admin')
    assert.equal(item.operatorName, '管理员')
    assert.deepEqual(item.operatorIdentity, { id: 'admin', displayName: '管理员', avatarUrl: '' })
    assert.equal(item.objectType, 'account_role')
    assert.equal(item.objectId, 'zhangsan')
    assert.equal(item.objectName, 'zhangsan')
    assert.equal(item.action, 'role_change')
    assert.equal(item.result, 'success')
    assert.match(item.createdAt, /^\d{4}-\d{2}-\d{2}T.*Z$/)
    assert.equal(item.before, undefined)
    assert.equal(item.after, undefined)

    const detail = await call('GET', `/v1/admin/audit/operations/${item.id}`)
    assert.equal(detail.status, 200)
    assert.deepEqual(detail.body.before, { role: 'user' })
    assert.deepEqual(detail.body.after, { role: 'admin' })
    assert.equal((await call('GET', '/v1/admin/audit/operations/999999')).status, 404)
  })

  test('筛选与分页', async () => {
    await seed()
    const byOperator = await call('GET', '/v1/admin/audit/operations?operator=lisi')
    assert.equal(byOperator.body.total, 1)
    assert.equal(byOperator.body.items[0].objectId, 'wangwu')

    // 对象按 id 或名称匹配：列表上看到的名字要能用来搜
    const byObject = await call('GET', '/v1/admin/audit/operations?object=研发')
    assert.equal(byObject.body.total, 1)
    assert.equal(byObject.body.items[0].objectType, 'group_quota')

    assert.equal((await call('GET', '/v1/admin/audit/operations?action=disable')).body.total, 1)

    const paged = await call('GET', '/v1/admin/audit/operations?page=2&pageSize=2')
    assert.equal(paged.body.total, 3)
    assert.equal(paged.body.items.length, 1)
    assert.equal(paged.body.page, 2)
    assert.equal(paged.body.pageSize, 2)

    // pageSize 超上限被压到 100，并且**回给界面的是收口之后的值**
    const capped = await call('GET', '/v1/admin/audit/operations?pageSize=9999')
    assert.equal(capped.body.pageSize, 100)
    assert.equal(capped.body.page, 1)

    // 时间范围：未来开始 = 一条都没有；坏的 ISO8601 是 400，不是"不限"
    assert.equal((await call('GET', '/v1/admin/audit/operations?startTime=2099-01-01T00:00:00Z')).body.total, 0)
    assert.equal((await call('GET', '/v1/admin/audit/operations?startTime=yesterday')).status, 400)
    assert.equal((await call('GET', '/v1/admin/audit/operations?startTime=2026-12-15T00:00:00Z&endTime=2026-12-14T00:00:00Z')).status, 400)

    // operator 与 object 必须 AND：两个字面筛选项同时给时不能互相覆盖（都当顶层 OR 键会）
    const combined = await call('GET', '/v1/admin/audit/operations?operator=admin&object=研发')
    assert.equal(combined.body.total, 1)
    assert.equal(combined.body.items[0].objectId, 'grp_1')

    // 同一字段内仍然是 OR：operator 的 name 命中照样算
    const byOperatorName = await call('GET', '/v1/admin/audit/operations?operator=管理员')
    assert.equal(byOperatorName.body.total, 2)
    assert.deepEqual(byOperatorName.body.items.map((item) => item.objectId).sort(), ['grp_1', 'zhangsan'])

    // 交叉不命中：operator=lisi 查不到 admin 的变更，不能因为 OR 覆盖而返回全部
    assert.equal((await call('GET', '/v1/admin/audit/operations?operator=lisi&object=研发')).body.total, 0)
  })

  test('枚举值拼错是 400 —— 静默回全部会让人以为"这个人改过这么多东西"', async () => {
    await seed()
    assert.equal((await call('GET', '/v1/admin/audit/operations?objectType=acount')).status, 400)
    assert.equal((await call('GET', '/v1/admin/audit/operations?action=delete')).status, 400)
    assert.equal((await call('GET', '/v1/admin/audit/task-runs?status=ok')).status, 400)
    assert.equal((await call('GET', '/v1/admin/audit/task-runs?taskType=manual')).status, 400)
  })

  test('任务运行接口：列表、筛选、详情、越权', async () => {
    fake.runs.push(
      runRow(),
      runRow({ runId: 'run_failed', status: 'error', errorCode: 'BUSY', errorMessage: '并发已满', traceId: 't-9', startedAt: new Date('2026-12-14T09:00:00.000Z'), endedAt: new Date('2026-12-14T09:00:01.000Z') }),
      runRow({ runId: 'run_chat', source: 'web', taskType: null }),
    )
    const all = await call('GET', '/v1/admin/audit/task-runs')
    assert.equal(all.body.total, 2)
    assert.ok(Array.isArray(all.body.items))

    const failed = await call('GET', '/v1/admin/audit/task-runs?status=failed')
    assert.deepEqual(failed.body.items.map((item) => item.runId), ['run_failed'])

    const detail = await call('GET', '/v1/admin/audit/task-runs/run_failed')
    assert.equal(detail.status, 200)
    assert.equal(detail.body.errorCode, 'BUSY')
    assert.equal(detail.body.traceId, 't-9')
    assert.equal(detail.body.status, 'failed')
    assert.equal((await call('GET', '/v1/admin/audit/task-runs/run_chat')).status, 404)
  })

  test('审计中的历史姓名快照和手工触发者都使用姓名展示', async () => {
    await seed()
    fake.runs.push(runRow({
      runId: 'run_manual',
      triggeredBy: 'zhangsan',
      startedAt: new Date('2026-12-14T10:00:00.000Z'),
      endedAt: new Date('2026-12-14T10:00:01.000Z'),
    }))

    const operations = (await call('GET', '/v1/admin/audit/operations?operator=lisi')).body.items
    assert.deepEqual(operations[0].operatorIdentity, {
      id: 'lisi',
      displayName: '李四',
      avatarUrl: '',
    })

    const runs = (await call('GET', `/v1/admin/audit/task-runs?operator=${encodeURIComponent('张三')}`)).body.items
    assert.equal(runs[0].operatorName, '张三')
    assert.deepEqual(runs[0].operatorIdentity, {
      id: 'zhangsan',
      displayName: '张三',
      avatarUrl: '',
    })
  })

  test('旧接口 /v1/admin/audit 不被新的审计前缀遮住', async () => {
    const { status, body } = await call('GET', '/v1/admin/audit?limit=1')
    assert.equal(status, 200)
    assert.deepEqual(body.events, [])
  })

  test('系统审计按当前账号资料展示操作者姓名，不把原始 ID 当姓名', async () => {
    await systemAudit.append({
      actor: 'zhangsan',
      action: 'auth.password_change',
      target: 'zhangsan',
      result: 'success',
    })
    const { status, body } = await call('GET', '/v1/admin/audit?limit=1')
    assert.equal(status, 200)
    assert.equal(body.events[0].actor, 'zhangsan')
    assert.deepEqual(body.events[0].actorIdentity, {
      id: 'zhangsan',
      displayName: '张三',
      avatarUrl: '',
    })
  })
})
