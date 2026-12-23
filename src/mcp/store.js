import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { isDeepStrictEqual } from 'node:util'
import { MASK, cleanServerEntry, cleanServers } from './validate.js'
import { validateConnector } from './migration.js'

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

function identity(username) {
  if (typeof username !== 'string' || !username.trim() || username !== username.trim()) throw new Error('Authenticated username required')
}

const publicFields = { id: true, code: true, visibility: true, name: true, url: true, description: true, enabled: true, exposure: true, timeoutSeconds: true, toolExposure: true }
const allFields = { ...publicFields, headers: true, ownerId: true }
const byCode = { code: 'asc' }
const revision = { id: 1 }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function advanceRevision(tx, version) {
  const changed = await tx.mcpCatalogRevision.updateMany({ where: { ...revision, version }, data: { version: { increment: 1 } } })
  if (!changed.count) throw new McpVersionConflictError((await tx.mcpCatalogRevision.findUniqueOrThrow({ where: revision })).version)
}

function configFromRow({ code, name, id, visibility, ownerId, timeoutSeconds, ...fields }) {
  return Object.fromEntries(Object.entries({ ...fields, timeout: timeoutSeconds }).filter(([, v]) => v != null))
}

function entryFromRow(row) {
  return { ...configFromRow(row), id: row.id, name: row.name, visibility: row.visibility, owner_id: row.ownerId }
}

function rowData(code, entry) {
  return { code, name: entry.name, visibility: entry.visibility, ownerId: entry.owner_id, url: entry.url, description: entry.description ?? null, enabled: entry.enabled ?? null,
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
  const currentConfig = () => config.runtime?.configSnapshot() ?? config
  const isEnabled = () => currentConfig().mcp?.enabled === true
  async function loadPolicy(policy = currentConfig().mcp) {
    const rows = await db(() => client.connectorAllowedUrl.findMany({ select: { url: true } }))
    return { maxServers: policy?.maxServers ?? 10, allowedUrls: rows.map(row => row.url) }
  }

  async function available(username, selected, configPolicy = currentConfig().mcp) {
    identity(username)
    if (configPolicy?.enabled !== true) return []
    const entries = []
    const rows = await db(() => client.mcpServer.findMany({ select: selected ? allFields : publicFields,
      where: { ...(selected && { id: { in: selected } }), AND: [
        { OR: [{ visibility: 'public' }, { visibility: 'private', ownerId: username }] },
        { OR: [{ enabled: true }, { enabled: null }] },
      ] }, orderBy: byCode }))
    const policy = await loadPolicy(configPolicy)
    for (const row of rows) {
      const { code, id, visibility, name } = row
      try {
        entries.push({ code, id, visibility, name, entry: cleanServers({ [code]: configFromRow(row) }, policy)[code] })
      } catch { logger.warn?.('跳过未通过当前安全策略的 MCP 配置', { name }) }
    }
    return entries
  }
  return {
    get enabled() { return isEnabled() },
    async listGrants() { return (await loadPolicy()).allowedUrls.sort() },
    async addGrant(url) { await db(() => client.connectorAllowedUrl.createMany({ data: [{ url }], skipDuplicates: true })) },
    async removeGrant(url) { await db(() => client.connectorAllowedUrl.deleteMany({ where: { url } })) },
    async revision() {
      return (await client.mcpCatalogRevision.findUniqueOrThrow({ where: revision })).version
    },
    async get() {
      return db(() => client.$transaction(async tx => {
        const { version } = await tx.mcpCatalogRevision.findUniqueOrThrow({ where: revision })
        const rows = await tx.mcpServer.findMany({ select: allFields, orderBy: byCode })
        return masked({ version, mcpServers: Object.fromEntries(rows.map(row => [row.code, entryFromRow(row)])) })
      }, { isolationLevel: 'RepeatableRead' }))
    },
    async listAvailable({ username } = {}) { return (await available(username)).map(({ entry, ...summary }) => ({ ...summary, description: entry.description ?? '' })) },
    async loadForRun({ username, ids } = {}, configPolicy = currentConfig().mcp) {
      identity(username)
      if (configPolicy?.enabled !== true) return {}
      if (!Array.isArray(ids) || !ids.length) return {}
      const selected = [...new Set(ids.filter(id => typeof id === 'string' && uuid.test(id)))]
      if (!selected.length) return {}
      return Object.fromEntries((await available(username, selected, configPolicy)).map(({ code, entry }) => [code, entry]))
    },
    async importConnectors({ username, version, entries, dryRun = false }) {
      identity(username)
      if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid version')
      if (!Array.isArray(entries) || typeof dryRun !== 'boolean') throw new Error('Invalid connector import')
      const policy = await loadPolicy()
      const pending = new Map(), errors = new Map()
      for (const { data, target, url } of entries) {
        try {
          const config = validateConnector(data)
          if (typeof target !== 'string' || !/^[a-z0-9_]{1,40}$/.test(target)) throw new Error('连接器目标 code 不合法')
          if (pending.has(target)) throw new Error(`连接器目标 code 重复：${target}`)
          const entry = cleanServerEntry(target, { ...config, url, enabled: false }, policy)
          pending.set(target, { ...entry, name: data.name.trim(), visibility: 'private', owner_id: username })
        } catch (error) {
          if (!dryRun) throw error
          errors.set(target, error.message)
        }
      }
      await client.$transaction(async tx => {
        if (dryRun || !pending.size) {
          const current = await tx.mcpCatalogRevision.findUniqueOrThrow({ where: revision })
          if (current.version !== version) throw new McpVersionConflictError(current.version)
        } else {
          await advanceRevision(tx, version)
        }
        const rows = await tx.mcpServer.findMany({ select: { code: true } })
        for (const { code } of rows) {
          const target = code.replace(/-/g, '_')
          if (pending.has(target)) errors.set(target, `连接器 code 已存在：${code}`)
        }
        let remaining = policy.maxServers - rows.length
        for (const target of pending.keys()) {
          if (!errors.has(target) && remaining-- <= 0) errors.set(target, `最多 ${policy.maxServers} 台 MCP 服务器`)
        }
        if (dryRun) return
        if (errors.size) throw new Error(errors.values().next().value)
        for (const [code, entry] of pending) {
          entry.id = randomUUID()
          await db(() => tx.mcpServer.create({ data: { id: entry.id, ...rowData(code, entry) } }))
        }
      }, { isolationLevel: dryRun ? 'RepeatableRead' : 'ReadCommitted' })
      if (dryRun) return errors
      const ids = Object.fromEntries(Array.from(pending, ([code, entry]) => [code, entry.id]))
      return { ids, async undo() {
        if (!pending.size) return
        const retained = await client.$transaction(async tx => {
          const current = await tx.mcpCatalogRevision.findUniqueOrThrow({ where: revision })
          await advanceRevision(tx, current.version)
          const rows = await tx.mcpServer.findMany({ select: allFields, where: { id: { in: Array.from(pending.values(), entry => entry.id) } } })
          const remove = [], changed = []
          for (const row of rows) {
            if (isDeepStrictEqual(entryFromRow(row), pending.get(row.code))) remove.push(row.id)
            else changed.push(row.code)
          }
          if (remove.length) await tx.mcpServer.deleteMany({ where: { id: { in: remove } } })
          return changed
        })
        if (retained.length) throw new Error(`连接器已修改，请手动检查：${retained.join('、')}`)
      } }
    },
    async put({ username, version, mcpServers }) {
      identity(username)
      if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid version')
      if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers)) throw new Error('Invalid mcpServers')
      const metadata = new Map()
      const policy = await loadPolicy()
      if (Object.keys(mcpServers).length > policy.maxServers) throw new Error(`最多 ${policy.maxServers} 台 MCP 服务器`)
      const incoming = Object.fromEntries(Object.entries(mcpServers).map(([code, { id, name, visibility, claimOwnership, ...entry }]) => {
        if (!/^[a-z0-9_]{1,40}$/.test(code)) throw new Error('Code 只能是 1–40 位小写字母、数字或下划线')
        if (typeof name !== 'string' || !name.trim() || /[\x00-\x1f\x7f]/.test(name)) throw new Error('Invalid display name')
        if (visibility !== undefined && !['public', 'private'].includes(visibility)) throw new Error('Invalid visibility')
        if (claimOwnership !== undefined && claimOwnership !== true) throw new Error('Invalid ownership claim')
        metadata.set(code, { id, name: name.trim(), visibility, claimOwnership })
        return [code, entry]
      }))
      return client.$transaction(async tx => {
        await advanceRevision(tx, version)
        const rows = await tx.mcpServer.findMany({ select: allFields })
        const previous = new Map(rows.map(row => [row.id, entryFromRow(row)]))
        const names = new Map(rows.map(row => [row.code, row.id]))
        const used = new Set()
        const servers = Object.fromEntries(Object.entries(incoming).map(([name, entry]) => {
          let { id, name: displayName, visibility, claimOwnership } = metadata.get(name)
          if (id === undefined) {
            if (names.has(name)) throw new Error('Existing server requires id')
            id = randomUUID()
          } else if (!previous.has(id) || used.has(id)) throw new Error('Invalid or duplicate server id')
          used.add(id)
          const old = previous.get(id)
          if (old && names.get(name) === id && !claimOwnership && displayName === old.name && visibility === old.visibility) {
            const persisted = rows.find(row => row.id === id)
            const visible = masked({ mcpServers: { [name]: configFromRow(persisted) } }).mcpServers[name]
            if (isDeepStrictEqual(entry, visible)) return [name, old]
          }
          try { entry = cleanServerEntry(name, entry, policy) }
          catch (error) { throw new Error(`连接器 ${name}：${error.message}`) }
          const headers = Object.entries(entry.headers ?? {}).flatMap(([key, value]) => value !== MASK ? [[key, value]] : old?.url === entry.url && Object.hasOwn(old.headers ?? {}, key) ? [[key, old.headers[key]]] : [])
          visibility ??= old?.visibility ?? 'private'
          let owner = old ? old.owner_id : username
          if (claimOwnership) {
            if (old?.visibility !== 'public' || owner !== null || visibility !== 'private') throw new Error('Invalid ownership claim')
            owner = username
          }
          if (visibility === 'private' && owner == null) throw new Error('Explicit ownership claim required')
          const result = { ...entry, id, name: displayName, visibility, owner_id: owner }
          if (headers.length) result.headers = Object.fromEntries(headers)
          else delete result.headers
          if (old?.visibility === 'private' && old.owner_id !== username && (names.get(name) !== id || !isDeepStrictEqual(old, result))) throw new Error('Private server modification requires owner')
          return [name, result]
        }))
        const removed = rows.filter(row => !used.has(row.id)).map(row => row.id)
        if (rows.some(row => !used.has(row.id) && row.visibility === 'private' && row.ownerId !== username)) throw new Error('Private server deletion requires owner')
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
