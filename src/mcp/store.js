import { randomUUID } from 'node:crypto'
import { requireStorage } from '../persistence/storage.js'
import { MASK, cleanServers } from './validate.js'

export class McpVersionConflictError extends Error {
  constructor(currentVersion) {
    super('这份 MCP 配置已被别处修改，请刷新后重试')
    this.code = 'version_conflict'
    this.currentVersion = currentVersion
  }
}

function masked(doc) {
  return { version: doc?.version ?? 0, mcpServers: Object.fromEntries(Object.entries(doc?.mcpServers ?? {}).map(([name, entry]) => [name, {
    ...entry, ...(entry.headers && { headers: Object.fromEntries(Object.keys(entry.headers).map(key => [key, MASK])) }),
  }])) }
}

export function createMcpStore({ config = {}, storage, logger = console } = {}) {
  requireStorage(storage, 'createMcpStore')
  const doc = storage.globalMap('mcp_catalog')
  const enabled = config.mcp?.enabled === true
  const policy = { maxServers: config.mcp?.maxServers || 10, allowedUrls: config.mcp?.allowedUrls }

  async function available(selected) {
    if (!enabled) return []
    const entries = []
    for (const [name, { id, ...entry }] of Object.entries((await doc.get('config'))?.mcpServers ?? {})) {
      if (!id || entry.enabled === false || (selected && !selected.has(id))) continue
      try {
        entries.push([name, id, cleanServers({ [name]: entry }, policy)[name]])
      } catch { logger.warn?.('跳过未通过当前安全策略的 MCP 配置', { name }) }
    }
    return entries
  }
  return {
    enabled,
    async get() { return masked(await doc.get('config')) },
    async listAvailable() { return (await available()).map(([name, id, entry]) => ({ id, name, description: entry.description ?? '' })) },
    async loadForRun({ ids } = {}) {
      if (!Array.isArray(ids) || !ids.length) return {}
      return Object.fromEntries((await available(new Set(ids))).map(([name, , entry]) => [name, entry]))
    },
    async put({ version, mcpServers }) {
      if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid version')
      if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers)) throw new Error('Invalid mcpServers')
      const ids = new Map()
      const incoming = cleanServers(Object.fromEntries(Object.entries(mcpServers).map(([name, { id, ...entry }]) => {
        if (name !== name.trim() || name in Object.prototype) throw new Error('Invalid server name')
        ids.set(name, id)
        return [name, entry]
      })), policy)
      if (version === 0) await doc.putIfAbsent('config', { version: 0, mcpServers: {} })
      const written = await doc.update('config', current => {
        if (current.version !== version) throw new McpVersionConflictError(current.version)
        const previous = new Map(Object.values(current.mcpServers).map(entry => [entry.id, entry]))
        const used = new Set()
        const servers = Object.fromEntries(Object.entries(incoming).map(([name, entry]) => {
          let id = ids.get(name)
          if (id === undefined) {
            if (Object.hasOwn(current.mcpServers, name)) throw new Error('Existing server requires id')
            id = randomUUID()
          } else if (!previous.has(id) || used.has(id)) throw new Error('Invalid or duplicate server id')
          used.add(id)
          const old = previous.get(id)
          const headers = Object.entries(entry.headers ?? {}).flatMap(([key, value]) => value !== MASK ? [[key, value]] : old?.url === entry.url && Object.hasOwn(old.headers ?? {}, key) ? [[key, old.headers[key]]] : [])
          const result = { ...entry, id }
          if (headers.length) result.headers = Object.fromEntries(headers)
          else delete result.headers
          return [name, result]
        }))
        return { version: version + 1, mcpServers: servers }
      })
      if (!written) throw new McpVersionConflictError(0)
      return masked(written)
    },
  }
}
