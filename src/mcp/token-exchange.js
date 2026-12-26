/**
 * 连接器令牌自动交换（RFC 8693 Token Exchange）。
 *
 * ── 解决什么 ────────────────────────────────────────────────────────────
 *
 * OAuth 型 MCP 连接器需要每个用户各自授权，内嵌页里连授权入口都没有。OIDC 登录
 * 已经证明了这个用户是谁，这里就用登录时留存的 IdP 令牌向 Keycloak 换一张
 * **目标 audience** 的短时令牌，运行时直接作为 Bearer 发给连接器 —— 用户无感。
 *
 * ── 安全边界（fail closed） ─────────────────────────────────────────────
 *
 *   - 用户令牌（access/refresh）按 username 加密存库（`oidc-tokens`），由 OIDC 回调写入；
 *   - **只有交换开关、OIDC、allowlist 和加密密钥全部就绪才保存/使用令牌**；
 *     缺密钥时直接不工作，绝不退化成 `plain:` 明文落库；
 *   - 换来的连接器令牌只在进程内存缓存，不落库、不下发浏览器、不写日志；
 *   - 记录带 keyId 与 generation：密钥换过、账号禁用/登出、配置热切换后在途 refresh
 *     不得写回；落库更新走 payload CAS，避免跨副本覆盖轮换后的 refresh token。
 */
import crypto from 'node:crypto'
import { createSecretBox } from '../credentials/secret-box.js'
import { requireStorage } from '../persistence/storage.js'
import { exchangeAccessToken, refreshOidcTokens, revokeOidcToken } from '../identity/oidc.js'

const COLLECTION = 'oidc-tokens'
const KEY = 'token'
/** 提前 30s 视为过期，避免贴着截止时间发出必然 401 的请求 */
const EXPIRY_SKEW_MS = 30_000
/** IdP 没给 expires_in 时给一个保守的缓存时间，到点重换 */
const FALLBACK_TTL_MS = 60_000
const MAX_BYTES = 64 * 1024
/** 超过这个时间没有更新过，视为过期凭证，清理任务会删除 */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** IdP 临时失败后的负缓存，避免每个 MCP 请求都重新等一轮超时 */
const NEGATIVE_TTL_MS = 30_000
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000

/** 终态授权错误：refresh token 被撤销后旧值已不可恢复，继续重试只会打爆 IdP */
function terminalGrantError(error) {
  return error?.error === 'invalid_grant'
}

export function createConnectorTokenBroker({ config, storage, logger = console, now = Date.now }) {
  requireStorage(storage, '连接器令牌交换')
  const dedicatedSecret = String(config?.mcp?.tokenExchange?.secret || '').trim()
  const passphrase = dedicatedSecret || config?.llm?.configSecret || ''
  const box = createSecretBox({ passphrase })
  // 记录里存 keyId，换过密钥的旧记录读到时直接清理，不尝试用新密钥硬解
  const keyId = passphrase ? crypto.createHash('sha256').update(passphrase).digest('hex').slice(0, 16) : ''
  const secretSource = dedicatedSecret ? 'dedicated' : box.enabled ? 'fallback' : 'missing'
  if (secretSource === 'fallback') logger?.warn?.('MCP_TOKEN_SECRET 未配置，OIDC 令牌沿用 LLM_CONFIG_SECRET 加密')
  if (secretSource === 'missing') logger?.warn?.('未配置 MCP_TOKEN_SECRET / LLM_CONFIG_SECRET，连接器自动授权禁用')

  const cache = new Map()
  const inflight = new Map()
  const negative = new Map()
  const generations = new Map()
  let configEpoch = 0
  let warnedNoSecret = false
  const current = () => config?.runtime?.configSnapshot?.() ?? config
  // 配置热切换（关闭/开启、换 issuer/client/audience）时递增 epoch 并清空进程内状态
  config?.runtime?.subscribe?.(() => {
    configEpoch += 1
    cache.clear(); inflight.clear(); negative.clear()
  })

  function settings() {
    const cfg = current()
    const exchange = cfg?.mcp?.tokenExchange || {}
    const oidc = cfg?.auth?.oidc || {}
    const audience = String(exchange.audience || '').trim()
    const scope = String(exchange.scope || '').trim()
    const issuer = String(oidc.issuer || '').trim()
    const clientId = String(oidc.clientId || '').trim()
    const servers = Array.isArray(exchange.servers) ? exchange.servers : []
    return {
      enabled: exchange.enabled === true && oidc.enabled === true && box.enabled
        && Boolean(audience) && Boolean(issuer && clientId) && servers.length > 0,
      audience, scope, issuer, clientId,
      servers,
      clientSecret: String(oidc.clientSecret || ''),
    }
  }

  function mapFor(username) {
    if (typeof username !== 'string' || !username.trim() || username !== username.trim()) {
      throw new Error('Authenticated username required')
    }
    return storage.mapFor(COLLECTION, username)
  }

  /** 缓存键带 IdP/client/audience/scope：配置变化时旧身份令牌不会被复用 */
  function cacheKey(username, cfg) {
    return `${username}|${cfg.issuer}|${cfg.clientId}|${cfg.audience}|${cfg.scope}`
  }

  function generationOf(username) {
    return generations.get(username) ?? 0
  }

  function guardFor(username) {
    return { epoch: configEpoch, generation: generationOf(username) }
  }

  function guardValid(username, guard) {
    return guard.epoch === configEpoch && guard.generation === generationOf(username)
  }

  /**
   * 按 username + issuer + client 串行化跨副本 refresh/callback/logout。
   * 协作式 Postgres advisory lock：所有 broker 都先拿锁再读写；不拿锁的进程不受影响。
   */
  async function withRefreshLock(username, cfg, fn) {
    const client = storage.client
    if (!client?.$transaction) return fn()
    const lockKey = `oidc-token:${username}:${cfg.issuer}:${cfg.clientId}`
    return client.$transaction(async tx => {
      // void 列 Prisma 反序列化不了，显式转成 text
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))::text AS locked`
      return fn()
    }, { timeout: 30_000, maxWait: 10_000 })
  }

  /** 跨副本 CAS：只在存储里的 payload 仍是自己读到的值时更新/删除 */
  async function casPut(username, expectedSealed, sealed) {
    const client = storage.client
    if (!client?.kv?.updateMany) {
      await mapFor(username).put(KEY, { sealed })
      return true
    }
    const result = await client.kv.updateMany({
      where: { collection: COLLECTION, owner: username, id: KEY, payload: { equals: { sealed: expectedSealed } } },
      data: { payload: { sealed } },
    })
    return result.count === 1
  }

  async function casTake(username, expectedSealed) {
    const client = storage.client
    if (!client?.kv?.deleteMany) {
      await mapFor(username).take(KEY)
      return true
    }
    const result = await client.kv.deleteMany({
      where: { collection: COLLECTION, owner: username, id: KEY, payload: { equals: { sealed: expectedSealed } } },
    })
    return result.count === 1
  }

  async function loadUserTokens(username, cfg) {
    const record = await mapFor(username).get(KEY)
    if (!record || typeof record.sealed !== 'string') return null
    let saved
    try { saved = JSON.parse(box.open(record.sealed)) } catch (error) {
      logger?.warn?.('OIDC 令牌记录无法解密，自动授权暂不可用', { username, err: error?.message })
      // 多半是密钥轮换/配置漂移；只删除自己读到的那一版，别误删并发写入的新记录
      await casTake(username, record.sealed)
      invalidate(username)
      return null
    }
    if (!saved || typeof saved !== 'object') return null
    if (saved.keyId !== keyId) {
      await casTake(username, record.sealed)
      invalidate(username)
      return null
    }
    // 长期无请求 / 已失效的凭证：读到时清理，避免 refresh token 永久残留
    if (Number(saved.updatedAt) && now() - Number(saved.updatedAt) > MAX_AGE_MS) {
      await casTake(username, record.sealed)
      invalidate(username)
      return null
    }
    // 换了 IdP / 换了 client 之后旧令牌不再是这个用户的身份凭证
    if (saved.issuer !== cfg.issuer || saved.clientId !== cfg.clientId) {
      await casTake(username, record.sealed)
      invalidate(username)
      return null
    }
    return {
      accessToken: typeof saved.accessToken === 'string' ? saved.accessToken : '',
      refreshToken: typeof saved.refreshToken === 'string' ? saved.refreshToken : '',
      expiresAt: Number(saved.expiresAt) || 0,
      refreshExpiresAt: Number(saved.refreshExpiresAt) || 0,
      scope: typeof saved.scope === 'string' ? saved.scope : '',
      sealed: record.sealed,
    }
  }

  /**
   * 登录回调落库。令牌只在服务端加密保存，接口与日志都不回显。
   * 交换关闭/无 allowlist/没有加密密钥时直接不写（fail closed），返回 false。
   */
  async function saveUserTokens(username, tokens, { expectedSealed = '', guard = null } = {}) {
    if (!tokens || (!tokens.accessToken && !tokens.refreshToken)) return false
    if (guard && !guardValid(username, guard)) return false
    if (!box.enabled) {
      if (!warnedNoSecret) {
        warnedNoSecret = true
        logger?.warn?.('未配置令牌加密密钥，连接器自动授权不保存 IdP 令牌')
      }
      return false
    }
    const cfg = settings()
    if (!cfg.enabled || cfg.servers.length === 0) return false
    const record = {
      keyId,
      issuer: cfg.issuer,
      clientId: cfg.clientId,
      accessToken: typeof tokens.accessToken === 'string' ? tokens.accessToken : '',
      refreshToken: typeof tokens.refreshToken === 'string' ? tokens.refreshToken : '',
      expiresAt: Number(tokens.expiresAt) || 0,
      refreshExpiresAt: Number(tokens.refreshExpiresAt) || 0,
      scope: typeof tokens.scope === 'string' ? tokens.scope : '',
      updatedAt: typeof tokens.updatedAt === 'number' ? tokens.updatedAt : now(),
    }
    const sealed = box.seal(JSON.stringify(record))
    if (!sealed.startsWith('gcm1:')) throw new Error('OIDC 令牌必须加密保存')
    if (Buffer.byteLength(sealed) > MAX_BYTES) throw new Error('OIDC 令牌记录超出上限')
    if (expectedSealed) {
      const ok = await casPut(username, expectedSealed, sealed)
      if (ok) negative.delete(cacheKey(username, cfg))
      return ok
    }
    // 登录回调写入与 refresh/logout 串行，避免并发 callback/logout 互相覆盖
    return withRefreshLock(username, cfg, async () => {
      await mapFor(username).put(KEY, { sealed })
      invalidate(username)
      return true
    })
  }

  function invalidate(username) {
    const prefix = `${username}|`
    for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key)
    for (const key of negative.keys()) if (key.startsWith(prefix)) negative.delete(key)
  }

  async function clearUserTokens(username, { revoke = true } = {}) {
    const cfg = settings()
    // 先撤销远端 refresh token，再删除本地记录；任何一步失败都保留记录并抛给调用方
    await withRefreshLock(username, cfg, async () => {
      const record = await mapFor(username).get(KEY)
      let saved = null
      if (record?.sealed) {
        try { saved = JSON.parse(box.open(record.sealed)) } catch { saved = null }
      }
      if (revoke && saved?.refreshToken && cfg.issuer && cfg.clientId) {
        await revokeOidcToken({
          issuer: cfg.issuer, clientId: cfg.clientId, clientSecret: cfg.clientSecret,
          token: saved.refreshToken,
        })
      }
      await mapFor(username).take(KEY)
    })
    // 撤销/删除成功后才推进 generation，失败不会留下“本地以为已撤销”的假象
    generations.set(username, generationOf(username) + 1)
    invalidate(username)
  }

  /** 周期清理长期未更新的记录；由 broker 创建时挂一个 6h unref 定时器 */
  async function pruneExpired() {
    if (!storage.usernames) return 0
    let removed = 0
    let owners = []
    try { owners = await storage.usernames(COLLECTION) } catch { return 0 }
    for (const username of owners) {
      try {
        const record = await mapFor(username).get(KEY)
        if (!record?.sealed) continue
        let saved
        try {
          saved = JSON.parse(box.open(record.sealed))
        } catch {
          // 解密失败的记录（旧密钥/坏数据）只条件删除自己读到的那一版
          await casTake(username, record.sealed)
          invalidate(username)
          removed += 1
          continue
        }
        const staleAt = Number(saved?.updatedAt) || (Number(saved?.refreshExpiresAt) || 0) || 0
        if (!staleAt || now() - staleAt > MAX_AGE_MS) {
          if (await casTake(username, record.sealed)) { invalidate(username); removed += 1 }
        }
      } catch (error) {
        logger?.warn?.('OIDC 令牌清理失败', { username, err: error?.message })
      }
    }
    return removed
  }
  const pruneTimer = setInterval(() => { pruneExpired().catch(() => {}) }, PRUNE_INTERVAL_MS)
  pruneTimer.unref?.()
  // 启动后带抖动清一轮：多副本同时启动时不至于一起扫全表
  setTimeout(() => { pruneExpired().catch((error) => logger?.warn?.('OIDC 令牌启动清理失败', { err: error?.message })) }, 5_000 + Math.floor(Math.random() * 25_000)).unref?.()

  async function refreshStored(username, stored, cfg, guard) {
    try {
      const refreshed = await refreshOidcTokens({
        issuer: cfg.issuer, clientId: cfg.clientId, clientSecret: cfg.clientSecret,
        refreshToken: stored.refreshToken,
      })
      if (!refreshed.accessToken) return null
      // 另一个副本可能已经轮换成功：只认存储里更新后的 refresh token，绝不覆盖
      const latest = await loadUserTokens(username, cfg)
      if (latest?.refreshToken && latest.refreshToken !== stored.refreshToken) return latest
      const next = {
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken || stored.refreshToken,
        expiresAt: refreshed.expiresAt,
        scope: refreshed.scope || stored.scope,
        updatedAt: now(),
      }
      const saved = await saveUserTokens(username, next, { expectedSealed: stored.sealed, guard })
      if (saved) return next
      // CAS 失败说明他副本已改/已删：以存储为准，旧结果直接丢弃
      const latestAfterSave = await loadUserTokens(username, cfg)
      return latestAfterSave && latestAfterSave.expiresAt - EXPIRY_SKEW_MS > now() ? latestAfterSave : null
    } catch (error) {
      if (!terminalGrantError(error)) throw error
      const latest = await loadUserTokens(username, cfg)
      if (latest?.refreshToken && latest.refreshToken !== stored.refreshToken) return latest
      // 只删除自己读到的那一版，TOCTOU 里他副本刚写入的新记录不会被误删
      await casTake(username, stored.sealed)
      invalidate(username)
      return null
    }
  }

  async function ensureUserAccessToken(username, stored, cfg, guard, { force = false } = {}) {
    if (!force && stored.accessToken && stored.expiresAt - EXPIRY_SKEW_MS > now()) return stored
    if (!stored.refreshToken) return null
    return refreshStored(username, stored, cfg, guard)
  }

  async function exchangeForUser(username, cfg, stored, guard, { forceRefresh = false } = {}) {
    const usable = await ensureUserAccessToken(username, stored, cfg, guard, { force: forceRefresh })
    if (!usable) return ''
    const exchanged = await exchangeAccessToken({
      issuer: cfg.issuer, clientId: cfg.clientId, clientSecret: cfg.clientSecret,
      subjectToken: usable.accessToken, audience: cfg.audience, scope: cfg.scope,
    })
    if (!exchanged.accessToken) return ''
    if (!guardValid(username, guard)) return ''
    cache.set(cacheKey(username, cfg), {
      token: exchanged.accessToken,
      expiresAt: exchanged.expiresAt || now() + FALLBACK_TTL_MS,
    })
    return exchanged.accessToken
  }

  function allowsConfig(cfg, server) {
    const servers = cfg.servers || []
    return servers.includes('*') || (typeof server === 'string' && servers.includes(server))
  }

  return {
    /** 当前配置是否足以进行自动交换（开关、OIDC、audience、加密密钥全部就绪） */
    enabled: () => settings().enabled,

    saveUserTokens,
    clearUserTokens,
    pruneExpired,
    /** 给健康检查/排障用的非敏感状态；不包含任何令牌内容 */
    diagnostics: () => ({
      enabled: settings().enabled,
      secretSource,
      servers: settings().servers,
      cacheEntries: cache.size,
    }),

    /** 连接器级 opt-in：allowlist 必须显式包含 `*` 或该 connector code */
    allows(server) {
      return allowsConfig(settings(), server)
    },

    /**
     * 取该用户当前可用的连接器令牌；拿不到返回空串（调用方回落现有流程）。
     * 同一用户的并发未命中走 single-flight；generation/epoch 变化后在途结果直接丢弃。
     */
    async accessToken(username) {
      const cfg = settings()
      if (!cfg.enabled) return ''
      const key = cacheKey(username, cfg)
      const hit = cache.get(key)
      if (hit && hit.expiresAt - EXPIRY_SKEW_MS > now()) return hit.token
      if (Number(negative.get(key)) > now()) return ''
      const pending = inflight.get(key)
      if (pending) return pending

      const guard = guardFor(username)
      const task = (async () => {
        return withRefreshLock(username, cfg, async () => {
          try {
            const stored = await loadUserTokens(username, cfg)
            if (!stored) return ''
            try {
              const token = await exchangeForUser(username, cfg, stored, guard)
              if (token) negative.delete(key)
              return token
            } catch (error) {
              // subject token 可能被上游撤销（仍显示未过期）：强制 refresh 后再试一次
              if (!terminalGrantError(error)) throw error
              const token = await exchangeForUser(username, cfg, stored, guard, { forceRefresh: true })
              if (token) negative.delete(key)
              return token
            }
          } catch (error) {
            // IdP 临时故障/超时：短时间内快速回落，别让每个 MCP 请求都等满超时
            if (guardValid(username, guard)) negative.set(key, now() + NEGATIVE_TTL_MS)
            throw error
          }
        })
      })()
      inflight.set(key, task)
      try { return await task } finally { inflight.delete(key) }
    },

    /** 令牌被上游拒绝（401）后调用：下一次请求会重新续期并交换 */
    invalidate,
  }
}
