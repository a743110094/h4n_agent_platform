import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { isDeepStrictEqual } from 'node:util'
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

const publicFields = { id: true, name: true, url: true, description: true, enabled: true, exposure: true, timeoutSeconds: true, toolExposure: true }
const allFields = { ...publicFields, headers: true }
const byName = { name: 'asc' }
const revision = { id: 1 }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function entryFromRow({ name, timeoutSeconds, ...fields }) {
  return Object.fromEntries(Object.entries({ ...fields, timeout: timeoutSeconds }).filter(([, v]) => v != null))
}

function rowData(name, entry) {
  return { name, url: entry.url, description: entry.description ?? null, enabled: entry.enabled ?? null,
    exposure: entry.exposure ?? null, timeoutSeconds: entry.timeout ?? null,
    headers: entry.headers ?? Prisma.DbNull, toolExposure: entry.toolExposure ?? Prisma.DbNull }
}

// Prisma invocation errors may include the data argument (including headers).
async function db(operation) {
  try { return await operation() } catch { throw new Error('MCP catalog storage failure') }
}

export function createMcpStore({ config = {}, storage, logger = console } = {}) {
  const client = storage?.client
  if (!client) throw new Error('createMcpStore requires storage.client')
  const enabled = config.mcp?.enabled === true
  const policy = { maxServers: config.mcp?.maxServers || 10, allowedUrls: config.mcp?.allowedUrls }

  async function available(selected) {
    if (!enabled) return []
    const entries = []
    const rows = await db(() => client.mcpServer.findMany({ select: selected ? allFields : publicFields,
      ...(selected && { where: { id: { in: selected } } }), orderBy: byName }))
    for (const row of rows) {
      const { name } = row
      const { id, ...entry } = entryFromRow(row)
      if (entry.enabled === false) continue
      try {
        entries.push([name, id, cleanServers({ [name]: entry }, policy)[name]])
      } catch { logger.warn?.('跳过未通过当前安全策略的 MCP 配置', { name }) }
    }
    return entries
  }
  return {
    enabled,
    async get() {
      return db(() => client.$transaction(async tx => {
        const { version } = await tx.mcpCatalogRevision.findUniqueOrThrow({ where: revision })
        const rows = await tx.mcpServer.findMany({ select: allFields, orderBy: byName })
        return masked({ version, mcpServers: Object.fromEntries(rows.map(row => [row.name, entryFromRow(row)])) })
      }, { isolationLevel: 'RepeatableRead' }))
    },
    async listAvailable() { return (await available()).map(([name, id, entry]) => ({ id, name, description: entry.description ?? '' })) },
    async loadForRun({ ids } = {}) {
      if (!Array.isArray(ids) || !ids.length) return {}
      const selected = [...new Set(ids.filter(id => typeof id === 'string' && uuid.test(id)))]
      if (!selected.length) return {}
      return Object.fromEntries((await available(selected)).map(([name, , entry]) => [name, entry]))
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
      return client.$transaction(async tx => {
        const changed = await tx.mcpCatalogRevision.updateMany({ where: { ...revision, version }, data: { version: { increment: 1 } } })
        if (!changed.count) throw new McpVersionConflictError((await tx.mcpCatalogRevision.findUniqueOrThrow({ where: revision })).version)
        const rows = await tx.mcpServer.findMany({ select: allFields })
        const previous = new Map(rows.map(row => [row.id, entryFromRow(row)]))
        const names = new Map(rows.map(row => [row.name, row.id]))
        const used = new Set()
        const servers = Object.fromEntries(Object.entries(incoming).map(([name, entry]) => {
          let id = ids.get(name)
          if (id === undefined) {
            if (names.has(name)) throw new Error('Existing server requires id')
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
        const removed = rows.filter(row => !used.has(row.id)).map(row => row.id)
        if (removed.length) await tx.mcpServer.deleteMany({ where: { id: { in: removed } } })
        for (const [name, entry] of Object.entries(servers)) {
          const { id } = entry
          if (names.get(name) === id && isDeepStrictEqual(previous.get(id), entry)) continue
          const data = rowData(name, entry)
          if (previous.has(id)) await db(() => tx.mcpServer.update({ where: { id }, data }))
          else await db(() => tx.mcpServer.create({ data: { id, ...data } }))
        }
        return masked({ version: version + 1, mcpServers: servers })
      }, { isolationLevel: 'ReadCommitted' })
    },
  }
}
