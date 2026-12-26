import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Errors } from '../errors.js'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createCodemodeExtension, createMcpExtension, createToolSearchExtension } from '@earendil-works/pi-coding-agent'
import { cleanServers } from '../mcp/validate.js'

// Keep the transport on the same SDK version as pi's client. pi-mcp is pi's
// private ESM dependency, not a top-level application dependency. npm hoists it
// to the root node_modules when pi-coding-agent pins the same exact version;
// older layouts nested it under pi-coding-agent.
const piPackageRoot = new URL('../', import.meta.resolve('@earendil-works/pi-coding-agent'))
const nestedPiMcp = new URL('node_modules/@earendil-works/pi-mcp/dist/index.js', piPackageRoot)
const transportModule = existsSync(fileURLToPath(nestedPiMcp))
  ? nestedPiMcp
  : new URL(import.meta.resolve('@earendil-works/pi-mcp'))

export function excludedHostTools(customTools) {
  return ['read', 'bash', 'powershell', 'edit', 'write', 'grep', 'find', 'ls'].filter(name => !customTools.some(t => t.name === name))
}

// pi 1.10 only resolves exposure aliases for configs it loads from mcp.json;
// entries handed to createMcpExtension() via loadConfig() are taken as-is.
const normalizeExposure = value => (value === 'codemode-deferred' ? 'codemode' : value)

export function toMcpEntries(mcpServers, allowedUrls, logger) {
  try {
    const clean = cleanServers(mcpServers ?? {}, { allowedUrls, maxServers: 50 })
    return Object.entries(clean).filter(([, entry]) => entry.enabled !== false).map(([name, entry]) => {
      // Do not let tenant headers select proxy routes, virtual hosts, etc.
      if (Object.keys(entry.headers ?? {}).some(k => !/^(authorization|x-api-key)$/i.test(k))) throw new Error('unsupported header')
      const { exposure, toolExposure, ...rest } = entry
      const config = {
        ...rest,
        exposure: normalizeExposure(exposure ?? 'direct'),
        ...(toolExposure ? { toolExposure: Object.fromEntries(Object.entries(toolExposure).map(([tool, mode]) => [tool, normalizeExposure(mode)])) } : {}),
      }
      return { name, config, source: 'ap-mcp-config', scope: 'global' }
    })
  } catch {
    logger?.warn?.('MCP configuration rejected by runtime policy')
    return []
  }
}

// Match the resolved session identity, including the published alias of the original agent.
export function isMcpOnlyAgent(config, id) {
  return Boolean(id && config?.onlyAgentIds?.some(value =>
    value.replace(/^market_/, '') === id.replace(/^market_/, '')))
}

function directOnly(entry) {
  const direct = mode => mode === 'hidden' ? 'hidden' : 'direct'
  const { config } = entry
  config.exposure = direct(config.exposure)
  if (config.toolExposure) {
    config.toolExposure = Object.fromEntries(Object.entries(config.toolExposure).map(([name, mode]) => [name, direct(mode)]))
  }
}

// bindExtensions starts discovery in the background. Do not send the prompt
// until each bound connector has an active, directly callable tool.
export async function waitForMcpTools(session, servers, timeoutMs = 10000) {
  const { mcpNamespace } = await import(transportModule.href)
  const required = Object.keys(servers ?? {}).map(mcpNamespace)
  const deadline = Date.now() + timeoutMs
  while (required.length) {
    const tools = session.getAllTools()
    if (tools.some(tool => !required.includes(tool.namespace?.name))) {
      throw Errors.forbidden('业务助手工具范围不匹配')
    }
    const active = new Set(session.getActiveToolNames())
    if (required.every(name => tools.some(tool => tool.namespace?.name === name && active.has(tool.name)))) return
    const left = deadline - Date.now()
    if (left <= 0) break
    await delay(Math.min(left, 25))
  }
  throw Errors.upstream('业务工具尚未就绪，请稍后重试')
}

const unavailableOAuthStore = {
  load: () => undefined,
  save() { throw new Error('MCP OAuth unavailable') },
  withRefreshLock: fn => fn(),
}

export async function fetchMcpResponse(url, init, logger, runId) {
  const response = await fetch(url, { ...init, redirect: 'error' })
  if (!response.ok) {
    const requestId = response.headers.get('x-request-id')
    if (/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestId ?? '')) {
      logger?.warn?.('MCP request failed', { runId, status: response.status, mcpRequestId: requestId })
    }
  }
  return response
}

/** 连接器是否已有静态凭据头（Authorization / X-API-Key）。有就不交换、不覆盖 */
function hasCredentialHeader(headers) {
  if (!headers) return false
  const names = new Headers(headers)
  return names.has('authorization') || names.has('x-api-key')
}

/** 合并配置头与本次请求头；缺凭据头时补上交换得到的 Bearer 令牌 */
function requestWithToken(init, approvedHeaders, token) {
  const headers = new Headers(approvedHeaders ?? {})
  if (init.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value))
  if (!headers.has('authorization') && !headers.has('x-api-key')) headers.set('Authorization', `Bearer ${token}`)
  return { ...init, headers }
}

/**
 * 连接器请求的 fetch 包装：没有静态凭据时自动带上 RFC 8693 交换来的短时令牌。
 * 交换未开启/用户没令牌/交换失败一律落回原路径（现有 MCP OAuth），不阻断这一轮。
 */
/** 401 自动重试只对可安全重放的请求生效：流式请求体与 tools/call 一律交给上层处理 */
function replayableRequest(init) {
  if (init?.body === undefined || init?.body === null) return true
  // 只有明确的只读 JSON-RPC 方法才允许自动重试；其余 body 形状默认不重放
  if (typeof init.body !== 'string') return false
  try {
    return ['initialize', 'ping', 'tools/list', 'resources/list', 'resources/templates/list', 'prompts/list']
      .includes(JSON.parse(init.body)?.method)
  } catch {
    return false
  }
}

export async function fetchWithConnectorToken(url, init, { approved, tokenBroker, server, username, runId, logger }) {
  const input = init ?? {}
  if (hasCredentialHeader(approved.headers) || hasCredentialHeader(input.headers)
    || tokenBroker?.enabled?.() !== true || tokenBroker?.allows?.(server) === false) {
    return fetchMcpResponse(url, input, logger, runId)
  }
  let token = ''
  try {
    token = await tokenBroker.accessToken(username)
  } catch (error) {
    logger?.warn?.('连接器令牌交换失败，回落到 MCP OAuth', { runId, err: error?.message })
  }
  if (!token) return fetchMcpResponse(url, input, logger, runId)

  const base = { ...input, redirect: 'error' }
  const response = await fetchMcpResponse(url, requestWithToken(base, approved.headers, token), logger, runId)
  if (response.status !== 401) return response
  // 无论是否重试，401 都先让缓存失效，避免后续请求继续用同一张过期令牌
  tokenBroker.invalidate?.(username)
  // 非安全/不可重放请求（如 tools/call、流式体）保留原始 401，交给上层 OAuth challenge 流程
  if (!replayableRequest(input)) return response

  let fresh = ''
  try {
    fresh = await tokenBroker.accessToken(username)
  } catch (error) {
    logger?.warn?.('连接器令牌重换失败', { runId, err: error?.message })
  }
  if (!fresh || fresh === token) return response
  let retried
  try {
    retried = await fetchMcpResponse(url, requestWithToken(base, approved.headers, fresh), logger, runId)
  } catch {
    // 二次请求网络错误不能覆盖第一次 401 —— 那才是认证问题的原始证据
    return response
  }
  if (retried.ok) {
    // 只有重试成功才丢弃原始 401 body；失败时要保留它作为完整证据
    try { await response.body?.cancel?.() } catch { /* 取消失败不影响成功结果 */ }
    return retried
  }
  // 第二次也是 401：说明新令牌同样被拒，立即失效，别让后续请求继续命中
  if (retried.status === 401) tokenBroker.invalidate?.(username)
  // 二次失败只附加上下文，不让它覆盖第一次 401（那才是认证问题的原始证据）
  try { await retried.body?.cancel?.() } catch { /* 忽略 */ }
  return response
}

export async function buildMcpExtensions({ runId, mcpServers, allowedUrls, oauth, tokenBroker = null, username, agentDir, startupWaitMs, logger, mcpOnly = false }) {
  const servers = toMcpEntries(mcpServers, allowedUrls, logger)
  if (mcpOnly) {
    if (!servers.length || servers.length !== Object.keys(mcpServers).length) {
      throw Errors.upstream('业务工具暂不可用，请稍后重试')
    }
    for (const server of servers) directOnly(server)
  }
  if (!servers.length) return []
  const { StreamableHttpTransport } = await import(transportModule.href)
  const endpoints = new Map(servers.map(s => [s.name, s.config]))
  const mcp = createMcpExtension({
    credentials: {
      // pi's credential-store API is synchronous; tokens load asynchronously in authProvider below.
      tokens: () => undefined,
      forServer: (name) => oauth?.forUser(username, name) ?? unavailableOAuthStore,
    },
    loadConfig: () => ({ servers, errors: [] }),
    logPath: path.join(agentDir, 'mcp.log'),
    createTransport({ name, config }) {
      const approved = endpoints.get(name)
      if (!approved || config.url !== approved.url) throw new Error('Unapproved MCP endpoint')
      return new StreamableHttpTransport({
        url: approved.url, headers: approved.headers, // literal; never pi config expressions
        authProvider: oauth?.provider({ username, server: name, serverUrl: approved.url, onChallenge(challenge) { oauth.challenges.set(`${username}:${name}`, challenge) } }),
        fetch(url, init) {
          if (String(url) !== approved.url) throw new Error('Unapproved MCP request')
          return fetchWithConnectorToken(url, init, { approved, tokenBroker, server: name, username, runId, logger })
        },
      })
    },
    ...(Number.isFinite(startupWaitMs) ? { startupWaitMs } : {}),
  })
  const headlessMcp = pi => mcp({ ...pi, registerCommand() {} }) // no /mcp login or config mutation
  if (mcpOnly) {
    // Exclude resource readers and indirect execution extensions. Preserve
    // re-registration as hidden when a connector withdraws a previously offered tool.
    return [pi => {
      const registered = new Set()
      return headlessMcp({
        ...pi,
        registerTool(tool) {
          if (!tool.namespace?.name?.startsWith('mcp__')) return
          if (tool.exposure === 'hidden' && !registered.has(tool.name)) return
          registered.add(tool.name)
          pi.registerTool(tool)
        },
      })
    }]
  }
  return [headlessMcp, createCodemodeExtension({ mode: 'on', models: false }), createToolSearchExtension()]
}
