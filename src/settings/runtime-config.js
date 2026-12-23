import { BY_CODE, SCHEMA, coerceSetting, configPathFor, normalizeSetting } from './store.js'
import { createSecretBox, maskKey } from '../credentials/secret-box.js'
import { validate } from '../config.js'

const VERSION_INTERVAL_MS = 5000
const FULL_TTL_MS = 300000
const definitions = SCHEMA.map(def => ({ ...def, path: configPathFor(def.code).split('.') }))
const readPath = (object, path) => path.reduce((value, key) => value[key], object)
const stringify = value => Array.isArray(value) ? value.join(',') : String(value)

function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) freeze(child)
  return Object.freeze(value)
}

function secureUrl(code, value) {
  let url
  try { url = new URL(value) } catch { throw new Error(`${code} 必须是完整 URL`) }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`${code} 必须是无凭据、查询参数或片段的 HTTPS URL`)
  }
}

function validateSnapshot(config) {
  validate(config, true)
  const { password, oidc, mode } = config.auth
  if (mode !== 'dev' && !password.enabled && !oidc.enabled) throw new Error('至少需要开启一种登录方式')
  if (oidc.enabled) {
    if (!oidc.clientId || !oidc.scopes.split(/\s+/).includes('openid')) throw new Error('开启 OIDC 前必须设置 Client ID，并在 scopes 中包含 openid')
    secureUrl('auth.oidc.issuer', oidc.issuer)
    secureUrl('auth.oidc.redirect_uri', oidc.redirectUri)
  }
  if (password.register.verifyEmail && (config.mail.transport !== 'smtp' || !config.mail.host || !config.mail.from)) {
    throw new Error('开启邮箱验证需要 SMTP 主机、发件人及 smtp 传输')
  }
  if (password.rateLimit.baseBlockMs > password.rateLimit.maxBlockMs) throw new Error('限流初次封禁时长不能大于最大封禁时长')
  if (config.limits.chatBodyLimitBytes < config.limits.bodyLimitBytes) throw new Error('聊天请求体上限不能小于普通请求体上限')
  for (const origin of config.artifacts.allowedOrigins) {
    let url
    try { url = new URL(origin) } catch { throw new Error('作品预览来源必须是 HTTP(S) 源') }
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('作品预览来源不能包含凭据、路径、查询或片段')
  }
  try { new Intl.DateTimeFormat('en', { timeZone: config.limits.quotaTimezone }) }
  catch { throw new Error('limits.quota_timezone 必须是合法时区') }
}

/** Business reads use one committed, immutable snapshot. The database is only touched by refresh and writes. */
export function createRuntimeConfig({ client, defaults, configSecret = defaults.llm.configSecret, logger = console, now = Date.now }) {
  const box = createSecretBox({ passphrase: configSecret })
  const baseline = structuredClone(defaults)
  const env = defaults.runtimeEnvKeys ?? new Set()
  const fallback = new Map(definitions.map(({ code, path }) => [code, readPath(baseline, path)]))
  // 保留空值表示跟随平台名，避免重置发件人时固化启动时的名称。
  if (!env.has('MAIL_FROM_NAME')) fallback.set('mail.from_name', '')
  const listeners = new Set()
  let current, inFlight, pollTimer, ttlTimer, polling, failure, api

  function build(rows, version) {
    const byCode = new Map(rows.map(row => [row.code, row]))
    const values = Object.create(null), metadata = Object.create(null)
    const config = structuredClone(baseline)
    for (const def of definitions) {
      const row = byCode.get(def.code)
      let raw = row ? row.value : fallback.get(def.code)
      let unreadable = false
      if (row && def.secret && raw) {
        try { raw = box.open(raw) } catch { raw = ''; unreadable = true }
      }
      const value = coerceSetting(def, normalizeSetting(def, raw))
      values[def.code] = value
      metadata[def.code] = { source: row ? 'db' : def.env?.split('|').some(key => env.has(key)) ? 'env' : 'default', updatedAt: row?.updatedAt?.getTime() ?? null, unreadable }
      readPath(config, def.path.slice(0, -1))[def.path.at(-1)] = value
    }
    // Keep the environment defaults for SMTP's port/from derivation, and apply that
    // derivation to database changes as well when the administrator left those fields unset.
    if (!byCode.has('mail.secure') && !env.has('MAIL_SMTP_SECURE')) config.mail.secure = values['mail.secure'] = config.mail.port === 465
    if (!byCode.has('mail.from') && !env.has('MAIL_FROM')) config.mail.from = values['mail.from'] = config.mail.user
    config.mail.fromName ||= config.platform.name
    validateSnapshot(config)
    return freeze({ revision: String(version), loadedAt: now(), values, metadata, config })
  }

  function publish(next) {
    if (current && BigInt(next.revision) < BigInt(current.revision)) return current
    const previous = current
    current = next
    failure = undefined
    if (pollTimer) {
      clearTimeout(ttlTimer)
      ttlTimer = setTimeout(() => refresh().catch(() => {}), FULL_TTL_MS).unref()
    }
    for (const listener of listeners) {
      try { listener({ previous, current }) } catch { logger.warn?.('运行期配置订阅者处理失败') }
    }
    return current
  }

  function markFailure() {
    failure = { message: '配置刷新失败，继续使用上一次有效配置', at: now() }
    logger.warn?.(failure.message)
  }

  async function version(tx) {
    const row = await tx.systemSettingRevision.findUniqueOrThrow({ where: { id: 1 }, select: { version: true } })
    return row.version
  }

  function refresh() {
    if (inFlight) return inFlight
    inFlight = client.$transaction(async tx => {
      const revision = await version(tx)
      const rows = await tx.systemSetting.findMany()
      return build(rows, revision)
    }, { isolationLevel: 'RepeatableRead' }).then(publish, error => {
      if (current) markFailure()
      throw error
    }).finally(() => { inFlight = undefined })
    return inFlight
  }

  async function poll() {
    if (polling || inFlight) return
    polling = true
    try {
      let revision
      try { revision = await version(client) } catch { markFailure(); return }
      if (!pollTimer) return
      if (String(revision) !== current.revision || failure || now() - current.loadedAt >= FULL_TTL_MS) {
        await refresh().catch(() => {})
      }
    } finally { polling = false }
  }

  function start() {
    snapshot()
    if (pollTimer) return
    pollTimer = setInterval(poll, VERSION_INTERVAL_MS).unref()
    ttlTimer = setTimeout(() => refresh().catch(() => {}), Math.max(0, FULL_TTL_MS - (now() - current.loadedAt))).unref()
  }

  function stop() {
    clearInterval(pollTimer)
    clearTimeout(ttlTimer)
    pollTimer = ttlTimer = undefined
    return inFlight?.catch(() => {})
  }

  function snapshot() {
    if (!current) throw new Error('运行期配置尚未加载')
    return current
  }

  function definition(code) {
    const def = BY_CODE.get(code)
    if (!def) throw new Error(`未知配置项：${code}`)
    return def
  }

  function get(code) {
    definition(code)
    return snapshot().values[code]
  }

  function status() {
    const { revision, loadedAt } = snapshot()
    return { revision, loadedAt,refreshIntervalMs: FULL_TTL_MS, refreshing: Boolean(inFlight), stale: Boolean(failure), lastError: failure?.message ?? null, failedAt: failure?.at ?? null }
  }

  function listForAdmin(module = '') {
    const { values, metadata } = snapshot()
    return SCHEMA.filter(def => !module || def.module === module).map(def => {
      const { code, type, min, max, maxLength, maxItems, required, secret, description } = def
      const { source, unreadable } = metadata[code]
      const value = values[code]
      return { module: def.module, code, type, values: def.values, min, max, maxLength, maxItems, required, secret, description, source,
        value: secret ? maskKey(value) : stringify(value), defaultValue: secret ? '' : stringify(fallback.get(code)),
        hasValue: secret ? Boolean(value || unreadable) : undefined, unreadable: secret ? unreadable : undefined }
    })
  }

  async function write(code, input, action) {
    const def = definition(code)
    if (action === 'clear' && !def.secret) throw new Error('只可清除敏感配置')
    if (action === 'set' && def.secret && input === '') return status()
    if (action === 'set' && (input === undefined || input === null)) throw new Error('缺少配置值')
    const value = normalizeSetting(def, action === 'set' ? input : def.secret ? '' : fallback.get(code))
    if (def.secret && value && !box.enabled) throw new Error('保存敏感配置必须配置 LLM_CONFIG_SECRET')
    const stored = def.secret ? box.seal(value) : value
    const where = { module_code: { module: def.module, code } }
    const fields = { value: stored, defaultValue: def.secret ? '' : stringify(fallback.get(code)), required: Boolean(def.required), secret: def.secret, description: def.description }
    const next = await client.$transaction(async tx => {
      // Serialize all writers, including direct SQL. The database trigger advances the revision in this transaction.
      await tx.$executeRaw`LOCK TABLE system_settings IN SHARE ROW EXCLUSIVE MODE`
      await tx.systemSetting.upsert({ where, update: fields, create: { module: def.module, code, ...fields } })
      const rows = await tx.systemSetting.findMany()
      const revision = await version(tx)
      return build(rows, revision)
    }, { isolationLevel: 'ReadCommitted' })
    // Publish the exact validated transaction result; an older in-flight reload cannot overwrite it.
    publish(next)
    return status()
  }

  function bind() {
    const config = {}
    for (const key of Object.keys(baseline)) Object.defineProperty(config, key, { enumerable: true, get: () => snapshot().config[key] })
    Object.defineProperty(config, 'runtime', { value: api })
    return Object.freeze(config)
  }

  api = {
    loadInitial: refresh, refresh, bind, start, stop, snapshot, status, get, listForAdmin,
    configSnapshot: () => snapshot().config,
    meta(code) { definition(code); return snapshot().metadata[code] },
    bool: get, int: get, string: get, list: get,
    set: (code, input) => write(code, input, 'set'),
    clear: code => write(code, '', 'clear'),
    resetToDefault: code => write(code, '', 'reset'),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  }
  return api
}
