import { Prisma } from '@prisma/client'

// Serial transactions with copy-on-write rollback. PG lock/constraint semantics
// belong in the integration suite; here we exercise projections and store logic.
export function createMcpTestStorage(allowedUrls = []) {
  let state = { version: 0, rows: new Map() }, queue = Promise.resolve()
  const reads = [], writes = []
  const normalize = data => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v === Prisma.DbNull ? null : v]))
  function tables(s) {
    return {
      mcpCatalogRevision: {
        findUniqueOrThrow: () => ({ version: s.version }),
        updateMany({ where, data }) {
          if (where.id !== 1 || where.version !== s.version) return { count: 0 }
          s.version += data.version.increment
          return { count: 1 }
        },
      },
      mcpServer: {
        findMany({ where, select, orderBy }) {
          reads.push({ where, select })
          const matches = (row, clause) => Object.entries(clause).every(([key, value]) => {
            if (key === 'AND') return value.every(c => matches(row, c))
            if (key === 'OR') return value.some(c => matches(row, c))
            return value?.in ? value.in.includes(row[key]) : row[key] === value
          })
          const rows = [...s.rows.values()].filter(r => !where || matches(r, where))
          if (orderBy) rows.sort((a, b) => a.code.localeCompare(b.code))
          return rows.map(r => Object.fromEntries(Object.keys(select).map(k => [k, r[k]])))
        },
        create({ data }) { writes.push(data.id); s.rows.set(data.id, normalize(data)) },
        update({ where, data }) { writes.push(where.id); s.rows.set(where.id, { ...s.rows.get(where.id), ...normalize(data) }) },
        deleteMany({ where }) { for (const id of where.id.in) { writes.push(id); s.rows.delete(id) } },
      },
    }
  }
  return { reads, writes, client: {
    connectorAllowedUrl: {
      findMany: () => allowedUrls.map(url => ({ url })),
      createMany({ data }) { for (const { url } of data) if (!allowedUrls.includes(url)) allowedUrls.push(url) },
      deleteMany({ where }) { const i = allowedUrls.indexOf(where.url); if (i !== -1) allowedUrls.splice(i, 1) },
    },
    get mcpServer() { return tables(state).mcpServer },
    $transaction(fn) {
      const result = queue.then(async () => {
        const draft = structuredClone(state)
        const value = await fn(tables(draft))
        state = draft
        return value
      })
      queue = result.catch(() => {})
      return result
    },
  } }
}
