import path from 'node:path'
import { createCodemodeExtension, createMcpExtension, createToolSearchExtension } from '@earendil-works/pi-coding-agent'
import { cleanServers } from '../mcp/validate.js'

// Keep the transport on the same SDK version as pi's client. pi-mcp is pi's
// private ESM dependency, not a top-level application dependency.
const transportModule = new URL('../node_modules/@earendil-works/pi-mcp/dist/index.js', import.meta.resolve('@earendil-works/pi-coding-agent'))

export function excludedHostTools(customTools) {
  return ['read', 'bash', 'powershell', 'edit', 'write', 'grep', 'find', 'ls'].filter(name => !customTools.some(t => t.name === name))
}

export function toMcpEntries(mcpServers, allowedUrls, logger) {
  try {
    const clean = cleanServers(mcpServers ?? {}, { allowedUrls, maxServers: 50 })
    return Object.entries(clean).filter(([, entry]) => entry.enabled !== false).map(([name, entry]) => {
      // Do not let tenant headers select proxy routes, virtual hosts, etc.
      if (Object.keys(entry.headers ?? {}).some(k => !/^(authorization|x-api-key)$/i.test(k))) throw new Error('unsupported header')
      return { name, config: { exposure: 'direct', ...entry }, source: 'ap-mcp-config', scope: 'global' }
    })
  } catch {
    logger?.warn?.('MCP configuration rejected by runtime policy')
    return []
  }
}

export async function buildMcpExtensions({ mcpServers, allowedUrls, agentDir, startupWaitMs, logger }) {
  const servers = toMcpEntries(mcpServers, allowedUrls, logger)
  if (!servers.length) return []
  const { StreamableHttpTransport } = await import(transportModule.href)
  const endpoints = new Map(servers.map(s => [s.name, s.config]))
  const mcp = createMcpExtension({
    credentials: {
      tokens: () => undefined,
      // Pi requests a store even for public endpoints; never load or persist OAuth credentials.
      forServer: () => ({ load: () => undefined, save() { throw new Error('MCP OAuth is disabled') } }),
    },
    loadConfig: () => ({ servers, errors: [] }),
    logPath: path.join(agentDir, 'mcp.log'),
    createTransport({ name, config }) {
      const approved = endpoints.get(name)
      if (!approved || config.url !== approved.url) throw new Error('Unapproved MCP endpoint')
      return new StreamableHttpTransport({
        url: approved.url, headers: approved.headers, // literal; never pi config expressions
        // No authProvider: a challenge must not start OAuth discovery or refresh.
        fetch(url, init) {
          if (String(url) !== approved.url) throw new Error('Unapproved MCP request')
          return fetch(url, { ...init, redirect: 'error' })
        },
      })
    },
    ...(Number.isFinite(startupWaitMs) ? { startupWaitMs } : {}),
  })
  const headlessMcp = pi => mcp({ ...pi, registerCommand() {} }) // no /mcp login or config mutation
  return [headlessMcp, createCodemodeExtension({ mode: 'on', models: false }), createToolSearchExtension()]
}
