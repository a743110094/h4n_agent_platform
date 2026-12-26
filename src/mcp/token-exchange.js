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
 *   - **只有交换开关、OIDC 和加密密钥三样都就绪才保存/使用令牌**。缺加密密钥时
 *     直接不工作，绝不退化成 `plain:` 明文落库（见 secret-box 的明文前缀）；
 *   - 换来的连接器令牌**只在进程内存缓存**，不落库、不下发浏览器、不写日志；
 *   - 过期前用 refresh_token 静默续期，再换一次；401 由调用方 `invalidate` 后重换；
 *   - 没开开关、用户没有令牌、Keycloak 拒绝交换：一律返回空串/抛错，调用方回落现有
 *     MCP OAuth 手动流程 —— 绝不能因为交换不可用而阻断对话。
 */
import { createSecretBox } from '../credentials/secret-box.js'
import { requireStorage } from '../persistence/storage.js'
import { exchangeAccessToken, refreshOidcTokens } from '../identity/oidc.js'

const COLLECTION = 'oidc-tokens'
const KEY = 'token'
/** 提前 30s 视为过期，避免贴着截止时间发出必然 401 的请求 */
const EXPIRY_SKEW_MS = 30_000
/** IdP 没给 expires_in 时给一个保守的缓存时间，到点重换 */
const FALLBACK_TTL_MS = 60_000
const MAX_BYTES = 64 * 1024
/** 超过这个时间没有更新过，视为过期凭证，读到时顺手清理 */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** IdP 临时失败后的负缓存，避免每个 MCP 请求都重新等一轮超时 */
const NEGATIVE_TTL_MS = 30_000

/** 终态授权错误：refresh token 被撤销/轮换后旧值已不可恢复，继续重试只会打爆 IdP */
function terminalGrantError(error) {
  return error?.error === 'invalid_grant'
}

export function createConnectorTokenBroker({ config, storage, logger = console, now = Date.now }) {
  requireStorage(storage, '连接器令牌交换')
  const dedicatedSecret = String(config?.mcp?.tokenExchange?.secret || '').trim()
  const box = createSecretBox({ passphrase: dedicatedSecret || config?.llm?.configSecret || '' })
  const cache = new Map()
  const inflight = new Map()
  const negative = new Map()
  let warnedNoSecret = false
  if (!dedicatedSecret && box.enabled) logger?.warn?.('MCP_TOKEN_SECRET 未配置，OIDC 令牌沿用 LLM_CONFIG_SECRET 加密')
  const current = () => config?.runtime?.configSnapshot?.() ?? config
  // 配置热切换（关闭/开启、换 issuer/client/audience）时清空所有进程内缓存
  config?.runtime?.subscribe?.(() => { cache.clear(); inflight.clear(); negative.clear() })

  function settings() {
    const cfg = current()
    const exchange = cfg?.mcp?.tokenExchange || {}
    const oidc = cfg?.auth?.oidc || {}
    const audience = String(exchange.audience || '').trim()
    const scope = String(exchange.scope || '').trim()
    const issuer = String(oidc.issuer || '').trim()
    const clientId = String(oidc.clientId || '').trim()
    return {
      enabled: exchange.enabled === true && oidc.enabled === true && box.enabled
        && Boolean(audience) && Boolean(issuer && clientId),
      audience, scope, issuer, clientId,
      servers: Array.isArray(exchange.servers) ? exchange.servers : [],
      clientSecret: String(oidc.clientSecret || ''),
    }
  }

  function mapFor(username) {
    if (typeof username !== 'string' || !username.trim() || username !== username.trim()) {
      throw new Error('Authenticated username required')
    }
    return storage.mapFor(COLLECTION, username)
  }

  /** 缓存键带 IdP/client：后台热切换或关闭再开启时旧身份令牌不会被复用 */
  function cacheKey(username, cfg) {
    return `${username}|${cfg.issuer}|${cfg.clientId}|${cfg.audience}|${cfg.scope}`
  }

  async function loadUserTokens(username, cfg) {
    const record = await mapFor(username).get(KEY)
    if (!record || typeof record.sealed !== 'string') return null
    let saved
    try { saved = JSON.parse(box.open(record.sealed)) } catch (error) {
      logger?.warn?.('OIDC 令牌记录无法解密，自动授权暂不可用', { username, err: error?.message })
      return null
    }
    if (!saved || typeof saved !== 'object') return null
    // 长期无请求 / 已失效的凭证：读到时清理，避免 refresh token 永久残留
    if (Number(saved.updatedAt) && now() - Number(saved.updatedAt) > MAX_AGE_MS) {
      await clearUserTokens(username)
      return null
    }
    // 换了 IdP / 换了 client 之后旧令牌不再是这个用户的身份凭证
    if (saved.issuer !== cfg.issuer || saved.clientId !== cfg.clientId) return null
    return {
      accessToken: typeof saved.accessToken === 'string' ? saved.accessToken : '',
      refreshToken: typeof saved.refreshToken === 'string' ? saved.refreshToken : '',
      expiresAt: Number(saved.expiresAt) || 0,
      scope: typeof saved.scope === 'string' ? saved.scope : '',
    }
  }

  /**
   * 登录回调落库。令牌只在服务端加密保存，接口与日志都不回显。
   * 交换关闭或没有加密密钥时**直接不写**（fail closed），返回 false。
   * @param {string} username
   * @param {{accessToken?: string, refreshToken?: string, expiresAt?: number, scope?: string}} tokens
   */
  async function saveUserTokens(username, tokens) {
    if (!tokens || (!tokens.accessToken && !tokens.refreshToken)) return false
    if (!box.enabled) {
      if (!warnedNoSecret) {
        warnedNoSecret = true
        logger?.warn?.('未配置 LLM_CONFIG_SECRET，连接器自动授权不保存 IdP 令牌')
      }
      return false
    }
    const cfg = settings()
    if (!cfg.enabled) return false
    const record = {
      issuer: cfg.issuer,
      clientId: cfg.clientId,
      accessToken: typeof tokens.accessToken === 'string' ? tokens.accessToken : '',
      refreshToken: typeof tokens.refreshToken === 'string' ? tokens.refreshToken : '',
      expiresAt: Number(tokens.expiresAt) || 0,
      scope: typeof tokens.scope === 'string' ? tokens.scope : '',
      updatedAt: typeof tokens.updatedAt === 'number' ? tokens.updatedAt : now(),
    }
    const sealed = box.seal(JSON.stringify(record))
    if (!sealed.startsWith('gcm1:')) throw new Error('OIDC 令牌必须加密保存')
    if (Buffer.byteLength(sealed) > MAX_BYTES) throw new Error('OIDC 令牌记录超出上限')
    await mapFor(username).put(KEY, { sealed })
    return true
  }

  async function clearUserTokens(username) {
    invalidate(username)
    try { await mapFor(username).take(KEY) } catch (error) {
      logger?.warn?.('清理 OIDC 令牌失败', { username, err: error?.message })
    }
  }

  /** 令牌被上游拒绝（401）后调用：下一次请求会重新续期并交换 */
  function invalidate(username) {
    const prefix = `${username}|`
    for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key)
    for (const key of negative.keys()) if (key.startsWith(prefix)) negative.delete(key)
  }

  /**
   * 续期用户 access_token。invalid_grant 时先重读存储：另一个副本可能已经轮换成功，
   * 新记录里的 refresh_token 是可用的；否则视为终态，清掉本地记录并回落。
   */
  async function refreshStored(username, stored, cfg) {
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
      try { await saveUserTokens(username, next) } catch (error) {
        logger?.warn?.('OIDC 令牌续期后保存失败', { username, err: error?.message })
      }
      return next
    } catch (error) {
      if (!terminalGrantError(error)) throw error
      const latest = await loadUserTokens(username, cfg)
      if (latest?.refreshToken && latest.refreshToken !== stored.refreshToken) return latest
      // 清理前再确认一次：TOCTOU 窗口里他副本刚写入的新 token 不能被误删
      const confirmed = await loadUserTokens(username, cfg)
      if (confirmed?.refreshToken && confirmed.refreshToken !== stored.refreshToken) return confirmed
      await clearUserTokens(username)
      return null
    }
  }

  async function ensureUserAccessToken(username, stored, cfg, { force = false } = {}) {
    if (!force && stored.accessToken && stored.expiresAt - EXPIRY_SKEW_MS > now()) return stored
    if (!stored.refreshToken) return null
    return refreshStored(username, stored, cfg)
  }

  async function exchangeForUser(username, cfg, stored, { forceRefresh = false } = {}) {
    const usable = await ensureUserAccessToken(username, stored, cfg, { force: forceRefresh })
    if (!usable) return ''
    const exchanged = await exchangeAccessToken({
      issuer: cfg.issuer, clientId: cfg.clientId, clientSecret: cfg.clientSecret,
      subjectToken: usable.accessToken, audience: cfg.audience, scope: cfg.scope,
    })
    if (!exchanged.accessToken) return ''
    cache.set(cacheKey(username, cfg), {
      token: exchanged.accessToken,
      expiresAt: exchanged.expiresAt || now() + FALLBACK_TTL_MS,
    })
    return exchanged.accessToken
  }

  return {
    /** 当前配置是否足以进行自动交换（开关、OIDC、audience、加密密钥全部就绪） */
    enabled: () => settings().enabled,

    saveUserTokens,
    clearUserTokens,

    /** 连接器级 opt-in：配置了 allowlist 时只对列出的 connector 注入令牌 */
    allows(server) {
      const servers = settings().servers
      return servers.length === 0 || servers.includes(server)
    },

    /**
     * 取该用户当前可用的连接器令牌；拿不到返回空串（调用方回落现有流程）。
     * 同一用户的并发未命中走 single-flight，避免多个请求同时旋转 refresh token。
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

      const task = (async () => {
        try {
          const stored = await loadUserTokens(username, cfg)
          if (!stored) return ''
          try {
            const token = await exchangeForUser(username, cfg, stored)
            if (token) negative.delete(key)
            return token
          } catch (error) {
            // subject token 可能被上游撤销（仍显示未过期）：强制 refresh 后再试一次
            if (!terminalGrantError(error)) throw error
            const token = await exchangeForUser(username, cfg, stored, { forceRefresh: true })
            if (token) negative.delete(key)
            return token
          }
        } catch (error) {
          // IdP 临时故障/超时：短时间内快速回落，别让每个 MCP 请求都等满超时
          negative.set(key, now() + NEGATIVE_TTL_MS)
          throw error
        }
      })()
      inflight.set(key, task)
      try { return await task } finally { inflight.delete(key) }
    },

    invalidate,
  }
}
