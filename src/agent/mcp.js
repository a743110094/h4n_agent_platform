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

export async function buildMcpExtensions({ runId, mcpServers, allowedUrls, oauth, username, agentDir, startupWaitMs, logger, mcpOnly = false }) {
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
          return fetchMcpResponse(url, init, logger, runId)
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
