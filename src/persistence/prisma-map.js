/**
 * PostgreSQL 版的「可持久化 Map」（Prisma 实现）。
 *
 * 与 mysql-map.js 一一对应：方法名、返回形状、**语义**都必须一致，因为上层
 * （项目 / 定时任务 / 作品元信息 / 账号 / 分享指针）全靠这个接口，换后端它们
 * 一行都不该改。
 *
 * 重点保真的三处（换后端最容易出错的地方）：
 *   1. put 是**幂等 upsert**（ON DUPLICATE KEY UPDATE → Prisma upsert），
 *      updated_at 自动刷新（schema 里 @updatedAt）。
 *   2. putIfAbsent / merge / update / take 的**原子性 + 行锁**：mysql 版是
 *      `SELECT … FOR UPDATE` + 事务。这里用 Prisma 交互式事务 + `SELECT … FOR UPDATE`
 *      原样复刻，锁的范围（只锁已存在的行）与“不存在返回 null 不凭空造”一致。
 *   3. countByField / countMatching 需要查 JSON 内部：jsonb 的 `payload->>'field'`
 *      比 MySQL 的 JSON_EXTRACT 干净，但 Prisma 的 groupBy/过滤表达不了，
 *      所以这两处用参数化的原生 SQL（字段名走标识符白名单）。
 */
import { Prisma } from '@prisma/client'

import { PAGE_DEFAULT, finishPage, escapeLike } from './page.js'

/**
 * payload 现在存在 jsonb 列里，Prisma 读出来已经是反序列化好的 JS 值。
 * 但为了兼容“历史遗留里可能混进字符串”的情况（老数据迁移、手工改库），
 * 仍然过一遍：是字符串就尝试 JSON.parse，坏掉的当 null（与旧版一致）。
 */
function parseValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      return null
    }
  }
  return value
}

/** 与文件版的 applyPatch 同语义：undefined 表示删字段，与「值为 null」区分开 */
function applyPatch(value, patch) {
  const next = { ...value }
  for (const [key, item] of Object.entries(patch)) {
    if (item === undefined) delete next[key]
    else next[key] = item
  }
  return next
}

const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * @param {object} params
 * @param {import('@prisma/client').PrismaClient} params.client
 * @param {string} params.collection  集合名（projects | cron | artifacts | shares | accounts）
 * @param {string} params.owner       username；全局集合传空串
 */
export function createPrismaMap({ client, collection, owner = '', logger = console }) {
  const key = { collection, owner }

  async function readOne(id) {
    const row = await client.kv.findUnique({
      where: { collection_owner_id: { ...key, id: String(id) } },
      select: { payload: true },
    })
    return row ? parseValue(row.payload) : null
  }

  async function writeOne(id, value) {
    await client.kv.upsert({
      where: { collection_owner_id: { ...key, id: String(id) } },
      create: { ...key, id: String(id), payload: value ?? Prisma.JsonNull },
      update: { payload: value ?? Prisma.JsonNull },
    })
  }

  /**
   * 读改写：事务 + 行锁。与 mysql-map 的 mutate 逐字对应。
   * `FOR UPDATE` 只在行存在时才锁得住；不存在时这两类方法本来就返回 null
   * 而不是凭空造一条，所以不处理“锁一个还不存在的行”。
   */
  async function mutate(id, apply) {
    return client.$transaction(async (tx) => {
      const rows = await tx.$queryRaw(
        Prisma.sql`SELECT payload FROM ap_kv WHERE collection = ${collection} AND owner = ${owner} AND id = ${String(id)} FOR UPDATE`,
      )
      if (!rows.length) return null
      const current = parseValue(rows[0].payload)
      if (current === null) {
        logger.warn?.('存储记录不是合法 JSON，拒绝在其上做增量更新', { collection, owner, id })
        return null
      }
      const next = apply(current)
      await tx.kv.update({
        where: { collection_owner_id: { ...key, id: String(id) } },
        data: { payload: next ?? Prisma.JsonNull },
      })
      return next
    })
  }

  return {
    dir: `postgres:ap_kv/${collection}/${owner || '*'}`,

    async all() {
      const rows = await client.kv.findMany({
        where: key, orderBy: { id: 'asc' }, select: { id: true, payload: true },
      })
      return rows.map((row) => parseValue(row.payload)).filter((v) => v !== null)
    },

    async entries() {
      const rows = await client.kv.findMany({
        where: key, orderBy: { id: 'asc' }, select: { id: true, payload: true },
      })
      return rows.map((row) => [row.id, parseValue(row.payload)]).filter(([, value]) => value !== null)
    },

    /**
     * 按 id 升序翻一页。游标从**行的 id** 算（不是解析后的记录），坏记录上不会死循环。
     * contains 是 id 子串筛选：走原生 LIKE（Prisma 的 contains 不转义通配符，
     * 且大小写行为取决于排序规则，这里用 ESCAPE 精确保留旧语义）。
     */
    async page({ cursor = '', limit = PAGE_DEFAULT, contains = '', fields = [] } = {}) {
      if (contains) {
        const like = `%${escapeLike(contains)}%`
        const names = [...new Set((fields || []).map(String))].filter(Boolean)
        for (const name of names) {
          if (!FIELD_RE.test(name)) throw new Error(`字段名不合法：${name}`)
        }
        const clauses = [`id ILIKE $3 ESCAPE '\\'`, ...names.map(name => (
          `COALESCE(payload->>'${name}', '') ILIKE $3 ESCAPE '\\'`
        ))]
        const params = [collection, owner, like]
        const cursorSql = cursor ? `AND id > $${params.push(String(cursor))}` : ''
        params.push(limit + 1)
        const rows = await client.$queryRawUnsafe(
          `SELECT id, payload FROM ap_kv
            WHERE collection = $1 AND owner = $2 ${cursorSql}
              AND (${clauses.join(' OR ')})
            ORDER BY id ASC LIMIT $${params.length}`,
          ...params,
        )
        const { page, hasMore, nextCursor } = finishPage(rows, limit, (row) => row.id)
        return { items: page.map((row) => parseValue(row.payload)).filter((v) => v !== null), hasMore, nextCursor }
      }
      const rows = await client.kv.findMany({
        where: { ...key, ...(cursor ? { id: { gt: String(cursor) } } : {}) },
        orderBy: { id: 'asc' }, take: limit + 1, select: { id: true, payload: true },
      })
      const { page, hasMore, nextCursor } = finishPage(rows, limit, (row) => row.id)
      return { items: page.map((row) => parseValue(row.payload)).filter((v) => v !== null), hasMore, nextCursor }
    },

    async many(ids) {
      const list = [...new Set((ids || []).map((id) => String(id)))].filter(Boolean)
      if (!list.length) return []
      const rows = await client.kv.findMany({
        where: { ...key, id: { in: list } }, orderBy: { id: 'asc' }, select: { id: true, payload: true },
      })
      return rows.map((row) => parseValue(row.payload)).filter((v) => v !== null)
    },

    async count({ contains = '', fields = [] } = {}) {
      if (contains) {
        const like = `%${escapeLike(contains)}%`
        const names = [...new Set((fields || []).map(String))].filter(Boolean)
        for (const name of names) {
          if (!FIELD_RE.test(name)) throw new Error(`字段名不合法：${name}`)
        }
        const clauses = [`id ILIKE $3 ESCAPE '\\'`, ...names.map(name => (
          `COALESCE(payload->>'${name}', '') ILIKE $3 ESCAPE '\\'`
        ))]
        const [row] = await client.$queryRawUnsafe(
          `SELECT COUNT(*)::int AS n FROM ap_kv
            WHERE collection = $1 AND owner = $2 AND (${clauses.join(' OR ')})`,
          collection, owner, like,
        )
        return Number(row?.n) || 0
      }
      return client.kv.count({ where: key })
    },

    /**
     * 按 payload 里某个顶层字段分组计数 → Map<值, 条数>。
     * 与 mysql-map 的例外同源：把“每组一行”在库里算出来，而不是把全部记录捞回 Node。
     * `COALESCE(…,'')` 把“字段不存在(null)”和“空串”并成一档（缺字段=没有分组）。
     */
    async countByField(field) {
      const name = String(field || '')
      if (!FIELD_RE.test(name)) throw new Error(`字段名不合法：${field}`)
      // 字段名拼进 -> 的键，必须是标识符，不能参数化；已用白名单校验。
      const rows = await client.$queryRawUnsafe(
        `SELECT COALESCE(payload->>'${name}', '') AS value, COUNT(*)::int AS n
           FROM ap_kv WHERE collection = $1 AND owner = $2 GROUP BY value`,
        collection, owner,
      )
      const out = new Map()
      for (const row of rows) {
        const k = row.value ?? ''
        out.set(k, (out.get(k) || 0) + (Number(row.n) || 0))
      }
      return out
    },

    /**
     * 数出同时满足若干 payload 字段条件的记录数。值一律按**字符串**比（`->>` 出的是文本），
     * notEquals 里“字段缺席也算不等于”（`IS NULL OR <>`），与旧版三值逻辑一致。
     */
    async countMatching(equals = {}, notEquals = {}) {
      const clauses = ['collection = $1', 'owner = $2']
      const params = [collection, owner]
      const pathOf = (field) => {
        const name = String(field || '')
        if (!FIELD_RE.test(name)) throw new Error(`字段名不合法：${field}`)
        return `payload->>'${name}'`
      }
      for (const [field, value] of Object.entries(equals)) {
        params.push(String(value))
        clauses.push(`${pathOf(field)} = $${params.length}`)
      }
      for (const [field, value] of Object.entries(notEquals)) {
        const expr = pathOf(field)
        params.push(String(value))
        clauses.push(`(${expr} IS NULL OR ${expr} <> $${params.length})`)
      }
      const rows = await client.$queryRawUnsafe(
        `SELECT COUNT(*)::int AS n FROM ap_kv WHERE ${clauses.join(' AND ')}`, ...params,
      )
      return Number(rows[0]?.n) || 0
    },

    get: (id) => readOne(id),
    put: async (id, value) => { await writeOne(id, value) },

    /** 已存在就原样返回已有的那条 —— 原子“创建一次”（唯一键冲突 → 读回已有） */
    putIfAbsent: async (id, value) => {
      try {
        await client.kv.create({ data: { ...key, id: String(id), payload: value ?? Prisma.JsonNull } })
        return value
      } catch (error) {
        if (error?.code === 'P2002') {
          const existing = await readOne(id)
          return existing
        }
        throw error
      }
    },

    merge: (id, patch) => mutate(id, (current) => applyPatch(current, patch)),
    update: (id, fn) => mutate(id, fn),

    delete: async (id) => {
      await client.kv.deleteMany({ where: { ...key, id: String(id) } })
    },

    /** 原子取出并删除：拿到旧值，或 null（不存在） */
    take: async (id) => client.$transaction(async (tx) => {
      const rows = await tx.$queryRaw(
        Prisma.sql`SELECT payload FROM ap_kv WHERE collection = ${collection} AND owner = ${owner} AND id = ${String(id)} FOR UPDATE`,
      )
      if (!rows.length) return null
      await tx.kv.deleteMany({ where: { ...key, id: String(id) } })
      return parseValue(rows[0].payload)
    }),
  }
}

/** 有哪些用户在这个集合下存过东西（定时任务的跨用户扫描用） */
export async function listOwners({ client, collection }) {
  const rows = await client.kv.findMany({
    where: { collection, NOT: { owner: '' } },
    distinct: ['owner'],
    select: { owner: true },
  })
  return rows.map((row) => row.owner)
}
