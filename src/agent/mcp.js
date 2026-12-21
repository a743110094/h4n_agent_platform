import path from 'node:path'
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

const unavailableOAuthStore = {
  load: () => undefined,
  save() { throw new Error('MCP OAuth unavailable') },
  withRefreshLock: fn => fn(),
}

export async function buildMcpExtensions({ mcpServers, allowedUrls, oauth, username, agentDir, startupWaitMs, logger }) {
  const servers = toMcpEntries(mcpServers, allowedUrls, logger)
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
          return fetch(url, { ...init, redirect: 'error' })
        },
      })
    },
    ...(Number.isFinite(startupWaitMs) ? { startupWaitMs } : {}),
  })
  const headlessMcp = pi => mcp({ ...pi, registerCommand() {} }) // no /mcp login or config mutation
  return [headlessMcp, createCodemodeExtension({ mode: 'on', models: false }), createToolSearchExtension()]
}
