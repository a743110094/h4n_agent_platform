/**
 * PostgreSQL + Prisma 的客户端工厂。
 *
 * 与 mysql.js 的分工一样：这里只负责“连上库”，并把连接串收口。
 * 表结构由 Prisma Migrate 管理（prisma/migrations），不在运行时建表 ——
 * 与 `CREATE TABLE IF NOT EXISTS` 相比，Migrate 记着“跑到第几版”，
 * 老库能按顺序补列，而不是靠一句永远空操作的建表语句。
 *
 * 启动流程里由 entrypoint / npm script 先跑 `prisma migrate deploy`，
 * 本函数只做一次连通性探活：连不上就当场抛，服务起不来（与旧行为一致）。
 */
import { PrismaClient } from '@prisma/client'

export function createPrismaClient({ config, logger = console }) {
  const url = config?.database?.url
  const client = new PrismaClient({
    datasources: url ? { db: { url } } : undefined,
    log: [{ emit: 'event', level: 'warn' }, { emit: 'event', level: 'error' }],
  })
  client.$on?.('warn', (e) => logger.warn?.('mysql→pg 驱动告警', { msg: e.message }))
  client.$on?.('error', (e) => logger.error?.('Prisma 错误', { msg: e.message }))
  return client
}

/** 连通性探活。缺表不会在这里暴露，会在第一次查询时以清晰的错误暴露。 */
export async function ensureSchema(client, logger = console) {
  await client.$queryRaw`SELECT 1`
  logger.info?.('PostgreSQL 连接已建立')
}
