/**
 * MCP 服务器条目的校验。
 *
 * 只做一件事：把用户填进来的东西收成一个**白名单形状**，收不进来的当场拒。
 * 为什么这么严 —— 这三个字段各自都是一条攻击面：
 *
 *   url      由**平台进程**直接 fetch（不是沙盒），指向内网就是 SSRF
 *   headers  值通常是长期凭据，会被我们存下来
 *   command  stdio 传输会在多租户 pod 里起任意进程，比 SANDBOX_MODE=local 还开
 *
 * 所以这里不是"顺手校验一下"，是这道功能唯一的安全边界。改宽之前先读 design.md。
 */

export const EXPOSURES = new Set(['codemode', 'codemode-deferred', 'deferred', 'direct', 'hidden'])

/**
 * 读接口里密钥的占位值。
 * 写接口收到这个值表示"没改，保留库里原来那个" —— 前端拿到的就是脱敏后的配置，
 * 原样提交回来才不会把真密钥覆盖成一串星号。
 */
export const MASK = '***'

/** pi 的服务器名规则：字母、数字、下划线、连字符（见 pi docs/mcp.md） */
const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/

/**
 * 条目里认得的字段。**白名单**而不是黑名单：pi 的配置还支持 `oauth`、`cwd`、`env`，
 * 那些在服务器场景里要么没有意义（每 run 临时目录、没有浏览器回调），要么危险。
 */
const ALLOWED_FIELDS = new Set(['url', 'headers', 'description', 'enabled', 'exposure', 'toolExposure', 'timeout'])

/** 一期明确拒绝的字段 —— 单独列出来是为了给出"为什么不行"，而不是一句"未知字段" */
const REJECTED_FIELDS = {
  command: 'stdio 传输这个部署不支持：它会在平台容器里起任意进程，越过沙盒隔离',
  args: 'stdio 传输这个部署不支持：它会在平台容器里起任意进程，越过沙盒隔离',
  env: 'stdio 传输这个部署不支持：它会在平台容器里起任意进程，越过沙盒隔离',
  cwd: 'stdio 传输这个部署不支持：它会在平台容器里起任意进程，越过沙盒隔离',
  oauth: 'OAuth 登录暂不支持（服务器侧没有浏览器可以完成授权回调），请改用 headers 带上令牌',
}

const MAX_DESCRIPTION = 200
const MAX_HEADERS = 20
const MAX_HEADER_VALUE = 2048
const MAX_TOOL_EXPOSURE = 50
const MAX_TIMEOUT = 600

const record = value => value !== null && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value))
const unsafeKey = key => key === 'prototype' || Object.hasOwn(Object.prototype, key)

function fail(message) {
  throw new Error(message)
}

/** 点分四段的 IPv4 私有/保留网段。挡的是**字面量**，不是解析 DNS（见 design.md 的天花板） */
function isPrivateIpv4(host) {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  if (parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false
  const [a, b] = parts.map(Number)
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||            // 链路本地，含云元数据 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)     // CGNAT
  )
}

function isPrivateHostname(host) {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (name === 'localhost' || name.endsWith('.localhost') || name === '0.0.0.0') return true
  if (isPrivateIpv4(name)) return true
  // IPv6 环回 / ULA / 链路本地
  return name === '::1' || /^f[cd][0-9a-f]{2}:/.test(name) || /^fe80:/.test(name)
}

/**
 * https + 不能指向本机/内网。
 *
 * `ponytail:` 只挡字面量，不解析 DNS —— "A 记录指向 169.254" 这种情况挡不住。
 * 真钉死要把 createTransport 换成"解析 → 校验 → 连这个 IP"，见 design.md D5。
 */
export function assertPublicHttpsUrl(raw) {
  if (typeof raw !== 'string') fail('url 必须是字符串')
  const text = raw.trim()
  if (!/^https:\/\//i.test(text) || /[\x00-\x20\x7f\\#*]/.test(text)) fail('url 必须是明确的 https 端点')
  if (!text) fail('url 不能为空')
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    fail(`url 不是合法地址：${text}`)
  }
  if (parsed.protocol !== 'https:') fail(`url 必须是 https://（当前 ${parsed.protocol}//）`)
  if (parsed.username || parsed.password) fail('url 里不要带用户名密码，令牌放 headers')
  if (isPrivateHostname(parsed.hostname)) fail(`url 不能指向本机或内网地址：${parsed.hostname}`)
  return parsed.toString()
}

function cleanHeaders(headers) {
  if (headers === undefined) return undefined
  if (!record(headers)) fail('headers 必须是对象')
  const out = {}
  const entries = Object.entries(headers)
  if (entries.length > MAX_HEADERS) fail(`headers 最多 ${MAX_HEADERS} 条，当前 ${entries.length}`)
  for (const [key, value] of entries) {
    const name = String(key)
    if (unsafeKey(name) || !HEADER_NAME_RE.test(name) || !/^(authorization|x-api-key)$/i.test(name)) fail(`headers 里的键名不合法：${name}`)
    if (value === MASK) {
      out[name] = MASK // 保留语义，由 store 在写入时换成库里那份
      continue
    }
    if (typeof value !== 'string' || /^\s*!|\$|[\x00-\x1f\x7f]/.test(value)) fail(`headers.${name} 必须是字面量字符串`)
    const text = value
    if (text.length > MAX_HEADER_VALUE) fail(`headers.${name} 太长（上限 ${MAX_HEADER_VALUE}）`)
    // 换行进 header 就是响应拆分 —— 这条必须挡在存储之前
    if (/[\r\n]/.test(text)) fail(`headers.${name} 不能包含换行`)
    out[name] = text
  }
  return out
}

function cleanToolExposure(map) {
  if (map === undefined) return undefined
  if (!record(map)) fail('toolExposure 必须是对象')
  const entries = Object.entries(map)
  if (entries.length > MAX_TOOL_EXPOSURE) fail(`toolExposure 最多 ${MAX_TOOL_EXPOSURE} 条`)
  const out = {}
  for (const [pattern, exposure] of entries) {
    const key = String(pattern).trim()
    if (unsafeKey(key) || !key || key.length > 100) fail(`toolExposure 里的工具名不合法：${pattern}`)
    if (!EXPOSURES.has(exposure)) fail(`toolExposure.${key} 的 exposure 不合法：${exposure}`)
    out[key] = exposure
  }
  return out
}

/** 单个条目。返回**只含白名单字段**的对象 */
export function cleanServerEntry(name, entry, { allowedUrls = [] } = {}) {
  if (!NAME_RE.test(name) || unsafeKey(name.replace(/-/g, '_'))) fail('不合法的服务器名')
  if (!record(entry)) fail(`服务器 ${name} 的配置必须是对象`)

  for (const [field, reason] of Object.entries(REJECTED_FIELDS)) {
    if (entry[field] !== undefined) fail(`服务器 ${name}：${reason}`)
  }
  if (entry.type !== undefined && !['http', 'streamable-http'].includes(entry.type)) {
    fail(`服务器 ${name}：只支持 streamable HTTP（type 只能是 http 或 streamable-http，当前 ${entry.type}）`)
  }
  if (entry.url === undefined) fail(`服务器 ${name} 缺少 url`)
  for (const field of Object.keys(entry)) {
    if (field === 'type') continue
    if (!ALLOWED_FIELDS.has(field)) fail(`服务器 ${name} 里有不认识的字段：${field}`)
  }

  const out = { url: assertPublicHttpsUrl(entry.url) }
  if (!Array.isArray(allowedUrls) || !allowedUrls.includes(out.url)) fail('url 不在 MCP_ALLOWED_URLS 内')

  const headers = cleanHeaders(entry.headers)
  if (headers) out.headers = headers

  if (entry.description !== undefined) {
    if (typeof entry.description !== 'string') fail('description 必须是字符串')
    const description = entry.description.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
    if (description.length > MAX_DESCRIPTION) fail(`服务器 ${name} 的描述太长（上限 ${MAX_DESCRIPTION}）`)
    if (description) out.description = description
  }
  if (entry.enabled !== undefined) {
    if (typeof entry.enabled !== 'boolean') fail('enabled 必须是布尔值')
    out.enabled = entry.enabled
  }
  if (entry.exposure !== undefined) {
    if (!EXPOSURES.has(entry.exposure)) {
      fail(`服务器 ${name} 的 exposure 只能是 ${[...EXPOSURES].join('|')}，当前 ${entry.exposure}`)
    }
    out.exposure = entry.exposure
  }
  const toolExposure = cleanToolExposure(entry.toolExposure)
  if (toolExposure) out.toolExposure = toolExposure
  if (entry.timeout !== undefined) {
    const timeout = entry.timeout
    if (!Number.isInteger(timeout) || timeout <= 0 || timeout > MAX_TIMEOUT) {
      fail(`服务器 ${name} 的 timeout 必须是 1~${MAX_TIMEOUT} 秒`)
    }
    out.timeout = timeout
  }
  return out
}

/**
 * 一整份 `mcpServers`。
 *
 * 名字的 `-` 与 `_` 视为同一个（pi 的规则）：`my-tools` 和 `my_tools` 同时存在时，
 * pi 会拒掉第二个，而错误信息在运行时才出现 —— 不如在这里就拒。
 */
export function cleanServers(mcpServers, { maxServers = 10, allowedUrls = [] } = {}) {
  if (!record(mcpServers)) {
    fail('mcpServers 必须是对象（{"<名称>": {...}}）')
  }
  const names = Object.keys(mcpServers)
  if (names.length > maxServers) fail(`最多 ${maxServers} 台 MCP 服务器，当前 ${names.length}`)

  const out = {}
  const seen = new Map()
  for (const rawName of names) {
    const name = String(rawName).trim()
    if (!NAME_RE.test(name)) fail(`服务器名只能用字母、数字、下划线、连字符（最长 40）：${rawName}`)
    const normalized = name.replace(/-/g, '_')
    if (seen.has(normalized)) fail(`服务器名 ${seen.get(normalized)} 与 ${name} 在 pi 里是同一个，请改名`)
    seen.set(normalized, name)
    out[name] = cleanServerEntry(name, mcpServers[rawName], { allowedUrls })
  }
  return out
}
