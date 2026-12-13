export function createAuditStore({ client }) {
  if (!client?.auditEvent) throw new Error('createAuditStore 需要 Prisma auditEvent model')

  return {
    async append(event) {
      return client.auditEvent.create({
        data: {
          actor: event.actor || null,
          action: event.action,
          target: event.target || null,
          result: event.result || 'success',
          ipAddress: event.ipAddress || null,
          requestId: event.requestId || null,
          traceId: event.traceId || null,
          metadata: event.metadata || undefined,
        },
      })
    },

    async page({ actor, action, from, to, cursor, limit = 50 }) {
      if ((from && !Number.isFinite(Date.parse(from))) || (to && !Number.isFinite(Date.parse(to)))) {
        throw new Error('审计时间筛选格式无效')
      }
      if (cursor && !/^[0-9]+$/.test(cursor)) throw new Error('审计 cursor 无效')
      const where = {
        ...(actor ? { actor } : {}),
        ...(action ? { action } : {}),
        ...(from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      }
      const rows = await client.auditEvent.findMany({
        where,
        ...(cursor ? { cursor: { id: BigInt(cursor) }, skip: 1 } : {}),
        take: Math.min(Math.max(Number(limit) || 50, 1), 200),
        orderBy: { id: 'desc' },
      })
      return rows.map((row) => ({ ...row, id: row.id.toString() }))
    },
  }
}
