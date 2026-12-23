/**
 * 结构化存储：PostgreSQL（Prisma）。**只有这一种。**
 *
 * 由 MySQL 迁移而来。表结构见 prisma/schema.prisma（Prisma Migrate 管理）。
 * 对外暴露的能力与 MySQL 版**完全一致**：
 *
 *   mapFor / globalMap   按 id 存一个小 JSON（项目、定时任务、作品元信息、
 *                        分享指针、账号）—— 底层是 prisma-map.js
 *   docs                 一整篇文档（长期记忆 MEMORY.md）
 *   blobs                作品每一版的文件正文
 *   usage                token 用量台账：只追加的明细行 + 按人/按天/按模型的汇总
 *
 * ── 关于“尽量用 ORM、尽量不手写 SQL” ──────────────────────────────────
 *
 * 绝大多数写入/读取/单条过滤/groupBy/aggregate 都走 Prisma Client。
 * 只有 Prisma 表达不了、且**必须**在库里算的几处用了参数化原生 SQL：
 *   - countByField（按 jsonb 字段分组）—— Prisma groupBy 不支持 JSON path
 *   - 按天汇总（date_trunc）、topUsers（按聚合结果分页）、topUsersPerModel（窗口函数）
 * 这些点都标了注释，且全部参数化，没有拼字符串注入面。
 */
import { createPrismaClient, ensureSchema } from './prisma.js'
import { createPrismaMap, listOwners } from './prisma-map.js'
import { assertSegment } from './paths.js'
import { Prisma } from '@prisma/client'

/**
 * 汇总行归一化：count/SUM 在 Prisma 里对 BIGINT 列回的是 **BigInt**（不是 Number，
 * 与 mysql2 当年回字符串是同一个道理：怕大数溢出）。不收口的话 JSON 序列化会直接抛，
 * 两个数相加也会变成 BigInt 拼接。这里统一转 Number。
 */
function toBucket(row) {
  const out = { ...row }
  for (const key of ['runs', 'input', 'output', 'cacheRead', 'tokens']) {
    if (key in out) out[key] = Number(out[key]) || 0
  }
  if ('lastAt' in out) out.lastAt = out.lastAt ? new Date(out.lastAt).toISOString() : null
  return out
}

/**
 * 「累计 / 当日」这一对数字的形状（替身从 test/helpers 里 import，防漂移）。
 * `tokens = input + output`，不含缓存读入 —— 与 telemetry/usage-store.js 同口径。
 */
export function toTotals(row = {}) {
  const bucket = (input, output) => {
    const i = Number(input) || 0
    const o = Number(output) || 0
    return { input: i, output: o, tokens: i + o }
  }
  return { total: bucket(row.totalInput, row.totalOutput), today: bucket(row.dayInput, row.dayOutput) }
}

/**
 * 建后端：连库（表结构由 Prisma Migrate 预先建好，见 prisma/migrations）。
 * 连不上就当场抛，服务起不来 —— 与旧行为一致。
 *
 * @param {object} [params.client] 已经建好的 PrismaClient（测试复用）。
 */
export async function createStorage({ config, logger = console, client: sharedClient = null }) {
  const client = sharedClient || createPrismaClient({ config, logger })
  const ownsClient = !sharedClient
  if (ownsClient) await ensureSchema(client, logger)

  return {
    driver: 'postgres',
    // 兼容旧字段名：上层/测试拿 storage.pool 当“连接句柄”。这里就是 PrismaClient。
    pool: client,
    client,

    mapFor: (collection, username) => createPrismaMap({
      client, collection, owner: assertSegment(username, 'username'), logger,
    }),

    /** 不按人分的集合（shares / accounts），理由见 schema.prisma 的 ap_kv 注释 */
    globalMap: (collection) => createPrismaMap({ client, collection, owner: '', logger }),

    /** 有哪些人在这个集合下存过东西。只给定时任务的跨用户扫描用 */
    usernames: (collection) => listOwners({ client, collection }),
    async hasAgentHead(id) {
      return Boolean(await client.kv.findFirst({ where: { collection: 'agents', id }, select: { id: true } }))
    },

    docs: {
      async read({ username, scope = '', kind = 'memory' }) {
        assertSegment(username, 'username')
        if (scope) assertSegment(scope, 'scope')
        const row = await client.doc.findUnique({
          where: { username_kind_scope: { username, kind, scope } }, select: { content: true },
        })
        return row?.content ?? ''
      },
      async write({ username, scope = '', kind = 'memory' }, content) {
        assertSegment(username, 'username')
        if (scope) assertSegment(scope, 'scope')
        await client.doc.upsert({
          where: { username_kind_scope: { username, kind, scope } },
          create: { username, kind, scope, content },
          update: { content },
        })
      },
      async remove({ username, scope = '', kind = 'memory' }) {
        assertSegment(username, 'username')
        if (scope) assertSegment(scope, 'scope')
        await client.doc.deleteMany({ where: { username, kind, scope } })
      },
      /** 整个作用域没了（项目被删）：不挑 kind，一并清掉 */
      async dropScope({ username, scope }) {
        if (!scope) return
        assertSegment(username, 'username')
        assertSegment(scope, 'scope')
        await client.doc.deleteMany({ where: { username, scope } })
      },
    },

    blobs: {
      /** 一整版一个事务：要么全在，要么一个都没有（避免“半个版本”） */
      async writeVersion({ username, id, version, files }) {
        await client.$transaction(async (tx) => {
          for (const file of files) {
            await tx.artifactFile.upsert({
              where: {
                username_artifactId_version_path: {
                  username, artifactId: id, version: Number(version), path: file.path,
                },
              },
              create: { username, artifactId: id, version: Number(version), path: file.path, content: file.content },
              update: { content: file.content },
            })
          }
        })
      },

      async readVersion({ username, id, version, paths }) {
        const rows = await client.artifactFile.findMany({
          where: { username, artifactId: id, version: Number(version) },
          select: { path: true, content: true },
        })
        const found = new Map(rows.map((row) => [row.path, row.content]))
        const out = new Map()
        for (const relPath of paths) {
          if (!found.has(relPath)) throw new Error(`第 ${version} 版的 ${relPath} 不存在（可能被手工删除）`)
          out.set(relPath, found.get(relPath))
        }
        return out
      },

      async removeVersion({ username, id, version }) {
        await client.artifactFile.deleteMany({ where: { username, artifactId: id, version: Number(version) } })
      },

      async removeArtifact({ username, id }) {
        await client.artifactFile.deleteMany({ where: { username, artifactId: id } })
      },

      async listVersion({ username, id, version }) {
        const rows = await client.artifactFile.findMany({
          where: { username, artifactId: id, version: Number(version) },
          select: { path: true }, orderBy: { path: 'asc' },
        })
        return rows.map((row) => row.path)
      },
    },

    usage: {
      /**
       * 记一行。**幂等**：同一个 runId 记第二次原样忽略（run_id 唯一键 +
       * skipDuplicates，等价于 MySQL 的 INSERT IGNORE）。不是覆盖。
       */
      async record({
        username, runId, source = 'web', modelId = '',
        input = 0, output = 0, cacheRead = 0, durationMs = 0, createdAt = null,
      }) {
        assertSegment(username, 'username')
        await client.usage.createMany({
          data: [{
            username,
            runId: String(runId),
            source: String(source).slice(0, 32),
            modelId: String(modelId || '').slice(0, 128),
            inputTokens: BigInt(Math.max(0, Math.round(Number(input) || 0))),
            outputTokens: BigInt(Math.max(0, Math.round(Number(output) || 0))),
            cacheReadTokens: BigInt(Math.max(0, Math.round(Number(cacheRead) || 0))),
            durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
            ...(createdAt ? { createdAt: new Date(createdAt) } : {}),
          }],
          skipDuplicates: true,
        })
      },

      /** 用户 × 模型交叉表（行数 = 真正产生过用量的组合数）。按 input+output 降序。 */
      async byUserAndModel({ since = null, usernames = null } = {}) {
        if (usernames && !usernames.length) return []
        const where = {
          ...(since ? { createdAt: { gte: new Date(since) } } : {}),
          ...(usernames ? { username: { in: usernames } } : {}),
        }
        const grouped = await client.usage.groupBy({
          by: ['username', 'modelId'],
          where,
          _count: { _all: true },
          _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true },
          _max: { createdAt: true },
        })
        const buckets = grouped.map((g) => toBucket({
          username: g.username,
          modelId: g.modelId,
          runs: g._count._all,
          input: g._sum.inputTokens,
          output: g._sum.outputTokens,
          cacheRead: g._sum.cacheReadTokens,
          lastAt: g._max.createdAt,
        }))
        // 按聚合结果排序（Prisma 不能 orderBy sum(a)+sum(b)）—— 组合数有界，内存排序无妨
        buckets.sort((a, b) => (b.input + b.output) - (a.input + a.output))
        return buckets
      },

      /** 每个模型一行（行数天然有界）。同时承担按模型页 / 全局合计 / 计价 token。 */
      async byModel({ since = null } = {}) {
        const where = since ? { createdAt: { gte: new Date(since) } } : {}
        const grouped = await client.usage.groupBy({
          by: ['modelId'],
          where,
          _count: { _all: true },
          _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true },
          _max: { createdAt: true },
        })
        const buckets = grouped.map((g) => {
          const input = Number(g._sum.inputTokens) || 0
          const output = Number(g._sum.outputTokens) || 0
          return toBucket({
            modelId: g.modelId,
            runs: g._count._all,
            input,
            output,
            cacheRead: g._sum.cacheReadTokens,
            lastAt: g._max.createdAt,
            tokens: input + output,
          })
        })
        buckets.sort((a, b) => (b.tokens - a.tokens) || String(a.modelId).localeCompare(String(b.modelId)))
        return buckets
      },

      /** 这个窗口里有几个人产生过用量。必须来自库（分页后不能靠前端数）。 */
      async countActiveUsers({ since = null } = {}) {
        const rows = await client.$queryRaw(
          Prisma.sql`SELECT COUNT(DISTINCT username)::int AS n FROM ap_usage WHERE (${since}::timestamptz IS NULL OR created_at >= ${since})`,
        )
        return Number(rows[0]?.n) || 0
      },

      /**
       * 用户维一页：按 token 降序、同数按用户名升序，keyset 分页。
       * 游标比的是聚合结果（HAVING），Prisma groupBy 表达不了 → 原生 SQL（参数化）。
       */
      async topUsers({ since = null, cursor = null, limit = 50 } = {}) {
        const at = cursor ? Number(cursor.tokens) : null
        const from = cursor ? String(cursor.username) : ''
        const rows = await client.$queryRaw(
          Prisma.sql`
            SELECT username, COUNT(*)::int AS runs,
                   SUM(input_tokens)::bigint AS input, SUM(output_tokens)::bigint AS output,
                   SUM(cache_read_tokens)::bigint AS "cacheRead", MAX(created_at) AS "lastAt",
                   (SUM(input_tokens) + SUM(output_tokens))::bigint AS tokens
            FROM ap_usage WHERE (${since}::timestamptz IS NULL OR created_at >= ${since})
            GROUP BY username
            HAVING (${at}::bigint IS NULL
                    OR (SUM(input_tokens) + SUM(output_tokens)) < ${at}
                    OR ((SUM(input_tokens) + SUM(output_tokens)) = ${at} AND username > ${from}))
            ORDER BY tokens DESC, username ASC LIMIT ${limit + 1}`,
        )
        return rows.map(toBucket)
      },

      /** 每个模型各自用得最多的前 N 人（ROW_NUMBER 窗口，Prisma 表达不了 → 原生 SQL）。 */
      async topUsersPerModel({ since = null, modelIds = [], limit = 20 } = {}) {
        if (!modelIds.length) return []
        const rows = await client.$queryRaw(
          Prisma.sql`
            SELECT "modelId", username, runs, input, output, "cacheRead", "lastAt", tokens FROM (
              SELECT model_id AS "modelId", username, COUNT(*)::int AS runs,
                     SUM(input_tokens)::bigint AS input, SUM(output_tokens)::bigint AS output,
                     SUM(cache_read_tokens)::bigint AS "cacheRead", MAX(created_at) AS "lastAt",
                     (SUM(input_tokens) + SUM(output_tokens))::bigint AS tokens,
                     ROW_NUMBER() OVER (
                       PARTITION BY model_id ORDER BY (SUM(input_tokens) + SUM(output_tokens)) DESC, username ASC
                     ) AS rn
              FROM ap_usage
              WHERE (${since}::timestamptz IS NULL OR created_at >= ${since})
                AND model_id IN (${Prisma.join(modelIds)})
              GROUP BY model_id, username
            ) ranked WHERE rn <= ${limit} ORDER BY "modelId" ASC, tokens DESC, username ASC`,
        )
        return rows.map(toBucket)
      },

      /** 一个用户的按天明细（旧到新）。可只算某个模型。 */
      async dailyForUser({ username, modelId = '', since = null }) {
        assertSegment(username, 'username')
        const rows = await client.$queryRaw(
          Prisma.sql`
            SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                   COUNT(*)::int AS runs, SUM(input_tokens)::bigint AS input,
                   SUM(output_tokens)::bigint AS output, SUM(cache_read_tokens)::bigint AS "cacheRead"
            FROM ap_usage
            WHERE username = ${username} AND (${String(modelId || '')} = '' OR model_id = ${String(modelId || '')})
              AND (${since}::timestamptz IS NULL OR created_at >= ${since})
            GROUP BY day ORDER BY day ASC`,
        )
        return rows.map(toBucket)
      },

      /** 一个人的累计 + 当日用量（额度闸门用）。两个 aggregate，避免把明细捞回 Node。 */
      async totalsForUser({ username, dayStart = null }) {
        assertSegment(username, 'username')
        const total = await client.usage.aggregate({
          where: { username },
          _sum: { inputTokens: true, outputTokens: true },
        })
        const today = dayStart
          ? await client.usage.aggregate({
            where: { username, createdAt: { gte: new Date(dayStart) } },
            _sum: { inputTokens: true, outputTokens: true },
          })
          : total
        return toTotals({
          totalInput: total._sum.inputTokens,
          totalOutput: total._sum.outputTokens,
          dayInput: today._sum.inputTokens,
          dayOutput: today._sum.outputTokens,
        })
      },

      /** 一个用户按天明细，再按模型拆一层（计价最小单元 = 一天 × 一个模型）。 */
      async dailyForUserByModel({ username, since = null }) {
        assertSegment(username, 'username')
        const rows = await client.$queryRaw(
          Prisma.sql`
            SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                   model_id AS "modelId", COUNT(*)::int AS runs, SUM(input_tokens)::bigint AS input,
                   SUM(output_tokens)::bigint AS output, SUM(cache_read_tokens)::bigint AS "cacheRead"
            FROM ap_usage
            WHERE username = ${username} AND (${since}::timestamptz IS NULL OR created_at >= ${since})
            GROUP BY day, model_id ORDER BY day ASC`,
        )
        return rows.map(toBucket)
      },

      /** 一个模型按天明细（全体用户合起来）。 */
      async dailyForModel({ modelId, since = null }) {
        const rows = await client.$queryRaw(
          Prisma.sql`
            SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                   COUNT(*)::int AS runs, SUM(input_tokens)::bigint AS input,
                   SUM(output_tokens)::bigint AS output, SUM(cache_read_tokens)::bigint AS "cacheRead"
            FROM ap_usage
            WHERE model_id = ${String(modelId || '')} AND (${since}::timestamptz IS NULL OR created_at >= ${since})
            GROUP BY day ORDER BY day ASC`,
        )
        return rows.map(toBucket)
      },
    },

    async close() {
      if (ownsClient) await client.$disconnect()
    },
  }
}

/**
 * 各 store 的统一入口检查：storage 缺了当场抛，不要静默退回别的后端。
 */
export function requireStorage(storage, who) {
  if (!storage?.mapFor) {
    throw new Error(`${who} 需要 storage（见 src/persistence/storage.js）：本服务只支持 PostgreSQL 存储`)
  }
  return storage
}
