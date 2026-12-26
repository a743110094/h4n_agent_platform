/**
 * 连接器令牌自动交换（RFC 8693 Token Exchange）。
 *
 * ── 解决什么 ────────────────────────────────────────────────────────────
 *
 * OAuth 型 MCP 连接器需要每个用户各自授权，内嵌页里连授权入口都没有。OIDC 登录
 * 已经证明了这个用户是谁，这里就用登录时留存的 IdP 令牌向 Keycloak 换一张
 * **目标 audience** 的短时令牌，运行时直接作为 Bearer 发给连接器 —— 用户无感。
 *
 * ── 边界 ────────────────────────────────────────────────────────────────
 *
 *   - 用户令牌（access/refresh）按 username 加密存库（`oidc-tokens`），由 OIDC 回调写入；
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

export function createConnectorTokenBroker({ config, storage, logger = console, now = Date.now }) {
  requireStorage(storage, '连接器令牌交换')
  const box = createSecretBox({ passphrase: config?.llm?.configSecret || '' })
  const cache = new Map()
  const current = () => config?.runtime?.configSnapshot?.() ?? config

  function settings() {
    const cfg = current()
    const exchange = cfg?.mcp?.tokenExchange || {}
    const oidc = cfg?.auth?.oidc || {}
    const audience = String(exchange.audience || '').trim()
    const scope = String(exchange.scope || '').trim()
    const issuer = String(oidc.issuer || '').trim()
    const clientId = String(oidc.clientId || '').trim()
    return {
      enabled: exchange.enabled === true && Boolean(audience) && Boolean(issuer && clientId),
      audience, scope, issuer, clientId,
      clientSecret: String(oidc.clientSecret || ''),
    }
  }

  function mapFor(username) {
    if (typeof username !== 'string' || !username.trim() || username !== username.trim()) {
      throw new Error('Authenticated username required')
    }
    return storage.mapFor(COLLECTION, username)
  }

  function cacheKey(username, cfg) {
    return `${username}|${cfg.audience}|${cfg.scope}`
  }

  async function loadUserTokens(username, cfg) {
    const record = await mapFor(username).get(KEY)
    if (!record || typeof record.sealed !== 'string') return null
    let saved
    try { saved = JSON.parse(box.open(record.sealed)) } catch {
      throw new Error('OIDC 令牌记录无法解密')
    }
    if (!saved || typeof saved !== 'object') return null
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
   * @param {string} username
   * @param {{accessToken?: string, refreshToken?: string, expiresAt?: number, scope?: string}} tokens
   */
  async function saveUserTokens(username, tokens) {
    if (!tokens || (!tokens.accessToken && !tokens.refreshToken)) return
    const cfg = settings()
    const record = {
      issuer: cfg.issuer,
      clientId: cfg.clientId,
      accessToken: typeof tokens.accessToken === 'string' ? tokens.accessToken : '',
      refreshToken: typeof tokens.refreshToken === 'string' ? tokens.refreshToken : '',
      expiresAt: Number(tokens.expiresAt) || 0,
      scope: typeof tokens.scope === 'string' ? tokens.scope : '',
    }
    const sealed = box.seal(JSON.stringify(record))
    if (Buffer.byteLength(sealed) > MAX_BYTES) throw new Error('OIDC 令牌记录超出上限')
    await mapFor(username).put(KEY, { sealed })
  }

  async function ensureUserAccessToken(username, stored, cfg) {
    if (stored.accessToken && stored.expiresAt - EXPIRY_SKEW_MS > now()) return stored
    if (!stored.refreshToken) return null
    const refreshed = await refreshOidcTokens({
      issuer: cfg.issuer, clientId: cfg.clientId, clientSecret: cfg.clientSecret,
      refreshToken: stored.refreshToken,
    })
    if (!refreshed.accessToken) return null
    const next = {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken || stored.refreshToken,
      expiresAt: refreshed.expiresAt,
      scope: refreshed.scope || stored.scope,
    }
    try { await saveUserTokens(username, next) } catch (error) {
      logger?.warn?.('OIDC 令牌续期后保存失败', { username, err: error?.message })
    }
    return next
  }

  return {
    /** 当前配置是否足以进行自动交换（开关打开 + audience + OIDC 配置齐全） */
    enabled: () => settings().enabled,

    saveUserTokens,

    /**
     * 取该用户当前可用的连接器令牌；拿不到返回空串（调用方回落现有流程）。
     * 换到一半失败（refresh/交换被拒）直接抛错，由调用方记日志并回落。
     */
    async accessToken(username) {
      const cfg = settings()
      if (!cfg.enabled) return ''
      const key = cacheKey(username, cfg)
      const hit = cache.get(key)
      if (hit && hit.expiresAt - EXPIRY_SKEW_MS > now()) return hit.token

      const stored = await loadUserTokens(username, cfg)
      if (!stored) return ''
      const usable = await ensureUserAccessToken(username, stored, cfg)
      if (!usable) return ''

      const exchanged = await exchangeAccessToken({
        issuer: cfg.issuer, clientId: cfg.clientId, clientSecret: cfg.clientSecret,
        subjectToken: usable.accessToken, audience: cfg.audience, scope: cfg.scope,
      })
      if (!exchanged.accessToken) return ''
      cache.set(key, {
        token: exchanged.accessToken,
        expiresAt: exchanged.expiresAt || now() + FALLBACK_TTL_MS,
      })
      return exchanged.accessToken
    },

    /** 令牌被上游拒绝（401）后调用：下一次请求会重新续期并交换 */
    invalidate(username) {
      const prefix = `${username}|`
      for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key)
    },
  }
}
