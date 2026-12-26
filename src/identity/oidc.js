/**
 * OIDC（OpenID Connect）登录的服务端逻辑。
 *
 * ── 只做两件事：发起授权、处理回调 ──────────────────────────────────────
 *
 *   1. buildAuthUrl()  —— 拼出 IdP 的 authorize 地址，带上 state / nonce / PKCE。
 *   2. handleCallback() —— 校验 state/nonce、用 code 换 token、验 id_token 的签名与
 *                          iss/aud/exp，最后把 id_token 里的 claims 交给调用方。
 *
 * 另外暴露一个 errorLogFields()：把库抛的错误摊平成日志字段，见下面的注释。
 *
 * 验签（JWKS、iss、aud、exp、nonce）**不自己写**，交给 openid-client —— 这是
 * 安全边界，自造 JWT 校验极易在 alg=none / 不校验 aud / JWKS 轮换上翻车。
 *
 * ── 状态放在哪 ──────────────────────────────────────────────────────────
 *
 * 这个模块**无状态**：state / nonce / codeVerifier 由调用方（server.js）在发起时
 * 塞进一次性签名 Cookie，回调时读出来再传回来。这样多副本无需共享内存即可工作。
 */
import * as oidc from 'openid-client'
import { assertAvatarUrl, assertFullName, assertPhone } from './user-store.js'

/**
 * 把 openid-client / oauth4webapi 的错误摊平成可记日志的字段。
 *
 * ⚠️ 只记 `message` 等于什么都没记：token 端点返回错误体时，message 固定是那句
 * 笼统的 "server responded with an error in the response body"，真正的
 * `error` / `error_description`（如 unauthorized_client、invalid_grant）和
 * HTTP 状态码在别的属性上。曾经因为只记 message，排查时只能手打 IdP 端点才看清原因。
 *
 * 字段名对不上时不会被 logger 报错，只会让日志少一列 —— 所以字段名由
 * test/oidc-provider.test.js 里那条真实错误响应的用例兜着。
 */
export function errorLogFields(error) {
  return {
    err: error?.message,
    errName: error?.name,
    oauthError: error?.error,
    oauthErrorDescription: error?.error_description,
    status: error?.status,
  }
}

/**
 * discovery 结果按 issuer+clientId 缓存。discovery 要打一次 IdP 的 well-known，
 * 每个登录都打一遍既慢又给对方添负担；配置不变时缓存一直有效。
 * key 里带 clientId/secret，改了配置自然换一条。
 */
let discoveryCache = new Map()

async function getConfig({ issuer, clientId, clientSecret }) {
  if (!issuer || !clientId) throw new Error('OIDC 未配置 issuer / client_id')
  const key = `${issuer}|${clientId}|${clientSecret ? 's' : ''}`
  const cache = discoveryCache
  if (cache.has(key)) return cache.get(key)
  // 10s 上限：IdP discovery/token 端点卡住时不能把 MCP 请求和对话无限拖住
  const config = await oidc.discovery(new URL(issuer), clientId, clientSecret || undefined, undefined, { timeout: 10 })
  oidc.enableNonRepudiationChecks(config)
  cache.set(key, config)
  return config
}

/** 配置变更后调一下，让下一次登录重新 discovery */
export function clearDiscoveryCache() {
  discoveryCache = new Map()
}

/**
 * 发起授权：返回 { url, state, nonce, codeVerifier }。
 * 调用方负责把 state/nonce/codeVerifier 存进一次性 Cookie。
 */
export async function buildAuthUrl({ issuer, clientId, clientSecret, redirectUri, scopes = 'openid profile email' }) {
  const config = await getConfig({ issuer, clientId, clientSecret })
  const state = oidc.randomState()
  const nonce = oidc.randomNonce()
  const codeVerifier = oidc.randomPKCECodeVerifier()
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier)

  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: scopes,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  })
  return { url: url.href, state, nonce, codeVerifier }
}

/** 外部 ID 上限：Keycloak 的 sub 是 36 字符 UUID，工号/邮箱也短于此 */
const ID_MAX = 128
/** 昵称上限，与 username 的 64 一致 */
const NICKNAME_MAX = 64

/**
 * 处理回调：校验并换取 id_token，返回 claims（含 sub / email / 外部 ID / 用户名候选）。
 * 校验失败（state/nonce 不符、验签失败、iss/aud/exp 不符）一律抛错，绝不返回半成品。
 *
 * @param {string} currentUrl 浏览器回调到的完整 URL（带 code/state）
 */
export async function handleCallback({
  issuer, clientId, clientSecret, redirectUri, currentUrl, state, nonce, codeVerifier,
  nicknameClaim, fullNameClaim, phoneClaim, avatarClaim, idClaim,
}) {
  const config = await getConfig({ issuer, clientId, clientSecret })
  // openid-client derives redirect_uri from the callback URL, not extra token parameters.
  const callbackUrl = new URL(redirectUri)
  callbackUrl.search = new URL(currentUrl).search
  const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
    expectedState: state,
    expectedNonce: nonce,
    pkceCodeVerifier: codeVerifier,
  })

  const claims = tokens.claims()
  if (!claims || typeof claims.sub !== 'string' || !claims.sub) {
    throw new Error('id_token 缺少 sub')
  }
  return {
    sub: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : '',
    // 显示昵称：按配置的 claim 取，取不到就是空串 —— **不倒退到别的 claim**。
    // 静默回退会让人以为名字配错了也能跑，真出问题时无法解释昵称到底来自哪里。
    nickname: pickClaim(claims, nicknameClaim, NICKNAME_MAX),
    fullName: pickProfileClaim(claims, fullNameClaim, assertFullName),
    phone: pickProfileClaim(claims, phoneClaim, assertPhone),
    avatarUrl: pickProfileClaim(claims, avatarClaim, assertAvatarUrl),
    // 外部用户 ID：按配置的 claim 取（默认 sub），取不到就是空串 —— **不倒退到 sub**。
    // 静默回退会让人以为 id_claim 配成 email 生效了，实际一直是 sub。
    oidcId: pickClaim(claims, idClaim, ID_MAX),
    claims,
    // 供服务端换取连接器令牌用。**只留在服务端**，调用方负责加密留存、不得下发浏览器或写日志。
    tokens: tokenBundle(tokens),
  }
}

/** 把 openid-client 的令牌响应收成平台内部形状；缺字段一律降级为空/0，而不是猜一个值。 */
function tokenBundle(tokens) {
  const accessToken = typeof tokens?.access_token === 'string' ? tokens.access_token : ''
  const refreshToken = typeof tokens?.refresh_token === 'string' ? tokens.refresh_token : ''
  const expiresIn = Number(tokens?.expires_in)
  const refreshExpiresIn = Number(tokens?.refresh_expires_in)
  return {
    accessToken,
    refreshToken,
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : 0,
    refreshExpiresAt: Number.isFinite(refreshExpiresIn) && refreshExpiresIn > 0 ? Date.now() + refreshExpiresIn * 1000 : 0,
    scope: typeof tokens?.scope === 'string' ? tokens.scope : '',
  }
}

export const TOKEN_EXCHANGE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token'

/**
 * 用 refresh_token 续期用户的 IdP access_token。
 * 失败一律抛错（调用方决定回落），不在这里吞掉。
 */
export async function refreshOidcTokens({ issuer, clientId, clientSecret, refreshToken }) {
  const config = await getConfig({ issuer, clientId, clientSecret })
  const tokens = await oidc.refreshTokenGrant(config, refreshToken)
  return tokenBundle(tokens)
}

/**
 * RFC 8693 Token Exchange：用用户的 IdP access_token 换取目标 audience 的短时令牌。
 * 需求方拿到的令牌与平台登录令牌隔离，只能用于声明的 audience。
 */
export async function exchangeAccessToken({ issuer, clientId, clientSecret, subjectToken, audience, scope }) {
  const config = await getConfig({ issuer, clientId, clientSecret })
  const tokens = await oidc.genericGrantRequest(config, TOKEN_EXCHANGE_GRANT_TYPE, {
    subject_token: subjectToken,
    subject_token_type: ACCESS_TOKEN_TYPE,
    requested_token_type: ACCESS_TOKEN_TYPE,
    audience,
    ...(scope ? { scope } : {}),
  })
  return tokenBundle(tokens)
}

/** RFC 7009 撤销（Keycloak revocation endpoint）；没有配置撤销端点时返回 false，不视为失败 */
export async function revokeOidcToken({ issuer, clientId, clientSecret, token, tokenTypeHint = 'refresh_token' }) {
  const config = await getConfig({ issuer, clientId, clientSecret })
  if (!config.serverMetadata().revocation_endpoint) return false
  await oidc.tokenRevocation(config, token, { token_type_hint: tokenTypeHint })
  return true
}

/**
 * 可选资料 claim 遇到超长或格式错误时只忽略本字段，既不截断成另一个值，
 * 也不让一次资料映射错误阻断已经通过的登录。
 */
export function pickProfileClaim(claims, claim, normalize) {
  if (typeof claim !== 'string' || !claim || typeof claims?.[claim] !== 'string') return ''
  try {
    return normalize(claims[claim])
  } catch {
    return ''
  }
}

/**
 * 从 claims 里取一个字符串字段。IdP 的返回值按**不可信输入**处理：只接受字符串，
 * 去掉控制字符（含换行、制表符）后 trim、截断。
 *
 * 刻意**不做** username 那套 ASCII 白名单清洗 —— 昵称要能写中文，`id_claim`
 * 也可能指向邮箱或带 `@` 的工号。取值也不参与任何判定（唯一性、邮箱匹配、鉴权），
 * 见 identity/user-store.js。
 */
export function pickClaim(claims, claim, max) {
  if (!claim) return ''
  const value = claims?.[claim]
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}

/** 昵称：同一套取值规则，上限 64 */
export function pickNickname(claims, claim) {
  return pickClaim(claims, claim, NICKNAME_MAX)
}

/** 回跳目标仅限同源路径：剥掉 hash（否则 oidc_code 拼进 fragment 读不到），拒绝协议相对、反斜杠与控制字符，防开放重定向。 */
export function safeReturnTo(raw) {
  const path = String(raw || '/').split('#')[0]
  return /^\/(?![/\\])/.test(path) && !/[\u0000-\u001f\u007f]/.test(path) ? path : '/'
}
