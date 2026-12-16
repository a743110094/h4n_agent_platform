/**
 * 会话存储接口（PostgreSQL + Prisma）。
 *
 * 隔离契约 #4：**所有读写都必须带 username**。接口层面就把 username 设成必填，
 * 避免出现 `WHERE session_key = ?` 这种“猜到 key 就能读别人会话”的实现。
 *
 * 会话本身是 pi 的 append-only JSONL 树，所以落库只追加新行，而不是每轮重写整段。
 *
 * 与 MySQL 版的语义一一对应（换后端不能改行为）：
 *   - save：事务内只追加新增行 + upsert 会话头；标题用 COALESCE 语义（已有非空标题不被覆盖）
 *   - list：keyset 翻页，排序键 (pinned, updated_at, session_key) 三段，决胜键防重复/漏
 *   - patch：并成一次更新；**只有改标题才刷新 updated_at**（置顶/归档/换项目不动排序时间）
 */
import { createPrismaClient } from '../persistence/prisma.js'
import { encodeCursor, decodeCursor, normalizeLimit } from './cursor.js'

function assertScoped(query, where) {
  if (!query?.username) throw new Error(`${where}: 缺少 username —— 会话读写必须按用户隔离（隔离契约 #4）`)
}

const TITLE_MAX_CHARS = 80
export function normalizeTitle(title) {
  return String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX_CHARS)
}

/** Prisma 的一行 → 列表行。列名映射只写一次，list / patch / search 共用 */
function toListRow(username) {
  return (row) => ({
    username,
    sessionKey: row.sessionKey,
    sessionId: row.sessionId,
    title: row.title || '',
    entryCount: row.entryCount,
    projectId: row.projectId || '',
    agentId: row.agentId || '',
    agentVersion: Number(row.agentVersion) || 0,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    createdAt: row.createdAt ? new Date(row.createdAt).getTime() : 0,
    updatedAt: new Date(row.updatedAt).getTime(),
  })
}

// 同一会话的追加与删除在所有进程间串行；锁随事务提交/回滚释放。
async function lockSession(tx, { username, sessionKey }) {
  const key = JSON.stringify([username, sessionKey])
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}

const LIST_SELECT = {
  sessionKey: true, sessionId: true, title: true, entryCount: true,
  projectId: true, agentId: true, agentVersion: true, pinned: true, archived: true, createdAt: true, updatedAt: true,
}

/**
 * @param {object} params
 * @param {import('@prisma/client').PrismaClient} [params.client] 共用的 PrismaClient（storage 已建好时传入）。
 *   不传就自己建一个 —— 只有直接拿这个 store 单测时才走那条路。
 */
export async function createPrismaStore({ config, logger, client: sharedClient = null }) {
  const client = sharedClient || createPrismaClient({ config, logger })
  const ownsClient = !sharedClient

  return {
    driver: 'postgres',

    async load(query) {
      assertScoped(query, 'store.load')
      const head = await client.cloudSession.findUnique({
        where: { username_sessionKey: { username: query.username, sessionKey: query.sessionKey } },
        /**
         * projectId / agentId / agentVersion 必须一起读出来。
         *
         * `load` 不只是"取正文"，装配上下文那一层（run-service 的 buildContext）
         * 也拿它判断这条会话属于哪个项目、绑了哪个 agent。少一列的表现不是报错，
         * 而是**每次都被当成"没有项目、通用 agent"** —— 项目指令与记忆、角色设定
         * 全都静默失效，而界面上什么都看不出来。
         */
        select: {
          sessionId: true, entryCount: true, title: true,
          projectId: true, agentId: true, agentVersion: true,
        },
      })
      if (!head) return null
      const lines = await client.cloudSessionEntry.findMany({
        where: { username: query.username, sessionKey: query.sessionKey },
        select: { payload: true }, orderBy: { seq: 'asc' },
      })
      return {
        sessionId: head.sessionId,
        lineCount: lines.length,
        entryCount: head.entryCount,
        title: head.title || '',
        projectId: head.projectId || '',
        agentId: head.agentId || '',
        agentVersion: Number(head.agentVersion) || 0,
        jsonl: lines.map((row) => row.payload).join('\n') + (lines.length ? '\n' : ''),
      }
    },

    async save(row) {
      assertScoped(row, 'store.save')
      await client.$transaction(async (tx) => {
        await lockSession(tx, row)
        const already = await tx.cloudSessionEntry.count({
          where: { username: row.username, sessionKey: row.sessionKey },
        })
        // 同一快照的另一个 run 已提交，不能把本轮的尾部拼到它的历史上。
        if (row.expectedLines !== undefined && already !== row.expectedLines) {
          throw new Error('会话已更新，请刷新后重试')
        }
        // 删除后同键重建可能恰好有相同行数；只有原卡的这次消费可以写回答案。
        if (row.genuiSource) {
          const { interactionId, consumedBy } = row.genuiSource
          const where = { collection_owner_id: { collection: 'genui', owner: row.username, id: interactionId } }
          const source = await tx.kv.findUnique({
            where,
            select: { payload: true },
          })
          if (source?.payload?.sessionKey !== row.sessionKey || source.payload.consumedBy !== consumedBy) {
            throw new Error('来源表单已失效，请刷新会话')
          }
          // 与正文同时提交；过期回收若先拿到行锁，不能覆盖新一轮消费。
          const { reservedUntil: _lease, ...payload } = source.payload
          await tx.kv.update({
            where: { ...where, payload: { path: ['consumedBy'], equals: consumedBy } },
            data: { payload: { ...payload, historySaved: true } },
          })
        }
        // 首轮也可能在生成表单后被删除，此时前后行数都是 0。
        if (row.interactionIds?.length) {
          const count = await tx.kv.count({ where: {
            collection: 'genui', owner: row.username, id: { in: row.interactionIds },
            payload: { path: ['sessionKey'], equals: row.sessionKey },
          } })
          if (count !== row.interactionIds.length) throw new Error('表单所在会话已删除')
        }
        const lines = String(row.jsonl || '').split('\n').filter(Boolean)

        // 只写新增部分：pi 的会话是 append-only，历史行不会被改写
        const toAppend = []
        for (let i = already; i < lines.length; i += 1) {
          toAppend.push({ username: row.username, sessionKey: row.sessionKey, seq: i, payload: lines[i] })
        }
        // 两个事务同时读到同一行数时，由唯一序号约束让后写者整笔回滚。
        if (toAppend.length) await tx.cloudSessionEntry.createMany({ data: toAppend })

        // COALESCE 保住已有标题：save 每轮都带候选标题，若它能覆盖，
        // 用户改过的名字会在下一轮对话后被悄悄改回去（rename 才是显式改名入口）。
        const existing = await tx.cloudSession.findUnique({
          where: { username_sessionKey: { username: row.username, sessionKey: row.sessionKey } },
          select: { title: true },
        })
        const incoming = normalizeTitle(row.title) || null
        const title = existing?.title && existing.title.trim() ? existing.title : incoming
        const now = new Date()

        await tx.cloudSession.upsert({
          where: { username_sessionKey: { username: row.username, sessionKey: row.sessionKey } },
          create: {
            username: row.username, sessionKey: row.sessionKey, sessionId: row.sessionId,
            title, entryCount: row.entryCount, updatedAt: now,
          },
          update: { sessionId: row.sessionId, entryCount: row.entryCount, title, updatedAt: now },
        })
        if (toAppend.length) logger?.debug?.('会话增量落库', { username: row.username, appended: toAppend.length })
      })
    },

    /**
     * 会话列表，keyset 翻页。排序 (pinned DESC, updated_at DESC, session_key DESC)。
     * 游标展开成 OR（Prisma 对复合游标的等价写法），与 cursor.js 的 cursorClause 同语义。
     */
    async list(query) {
      assertScoped(query, 'store.list')
      const where = { username: query.username }
      if (query.projectId !== undefined) where.projectId = String(query.projectId || '')
      if (!query.includeArchived) where.archived = false

      const cursor = decodeCursor(query.cursor)
      if (cursor) {
        const pinned = Boolean(cursor.pinned)
        const updatedAt = new Date(cursor.updatedAt)
        where.OR = [
          { pinned: { lt: pinned } },
          { pinned, updatedAt: { lt: updatedAt } },
          { pinned, updatedAt, sessionKey: { lt: cursor.sessionKey } },
        ]
      }

      const limit = normalizeLimit(query.limit)
      const rows = await client.cloudSession.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }, { sessionKey: 'desc' }],
        take: limit + 1,
        select: LIST_SELECT,
      })
      const hasMore = rows.length > limit
      const page = hasMore ? rows.slice(0, limit) : rows
      const items = page.map(toListRow(query.username))
      return { items, hasMore, nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : '' }
    },

    /** 置顶 / 归档 / 改项目归属 / 改标题。并成一次更新，避免并发互相覆盖。 */
    async patch(query) {
      assertScoped(query, 'store.patch')
      const data = {}
      if (query.title !== undefined) {
        data.title = normalizeTitle(query.title) || null
        // 只有改标题才刷新 updated_at（置顶/归档/换项目不该改变列表排序时间）
        data.updatedAt = new Date()
      }
      if (query.pinned !== undefined) data.pinned = Boolean(query.pinned)
      if (query.archived !== undefined) data.archived = Boolean(query.archived)
      if (query.projectId !== undefined) data.projectId = String(query.projectId || '')
      if (query.agentId !== undefined) data.agentId = String(query.agentId || '')
      if (query.agentVersion !== undefined) data.agentVersion = Number(query.agentVersion) || 0
      if (!Object.keys(data).length) return null
      await client.cloudSession.updateMany({
        where: { username: query.username, sessionKey: query.sessionKey }, data,
      })
      const row = await client.cloudSession.findUnique({
        where: { username_sessionKey: { username: query.username, sessionKey: query.sessionKey } },
        select: LIST_SELECT,
      })
      return row ? toListRow(query.username)(row) : null
    },

    /**
     * 搜索：标题走元数据，正文走 entry 的 LIKE。用原生 SQL 精确复刻 `LIKE … ESCAPE` 语义
     * （Prisma 的 contains 不转义通配符）。靠 username 把扫描面收在一个人的数据里。
     */
    async search(query) {
      assertScoped(query, 'store.search')
      const keyword = String(query.q || '').trim()
      if (!keyword) return []
      const like = `%${keyword.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`
      const limit = Number(query.limit) || 50
      const rows = await client.$queryRaw`
        SELECT s.session_key, s.session_id, s.title, s.entry_count, s.project_id, s.pinned, s.archived,
               s.created_at, s.updated_at,
               (s.title LIKE ${like} ESCAPE '\\') AS title_hit
        FROM ap_cloud_session s
        WHERE s.username = ${query.username} AND (
          s.title LIKE ${like} ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM ap_cloud_session_entry e
                     WHERE e.username = s.username AND e.session_key = s.session_key AND e.payload LIKE ${like} ESCAPE '\\')
        )
        ORDER BY s.pinned DESC, s.updated_at DESC LIMIT ${limit}`
      return rows.map((row) => ({
        username: query.username,
        sessionKey: row.session_key,
        sessionId: row.session_id,
        title: row.title || '',
        entryCount: row.entry_count,
        projectId: row.project_id || '',
        pinned: Boolean(row.pinned),
        archived: Boolean(row.archived),
        createdAt: row.created_at ? new Date(row.created_at).getTime() : 0,
        updatedAt: new Date(row.updated_at).getTime(),
        matchedIn: row.title_hit ? 'title' : 'content',
        snippet: '',
      }))
    },

    async rename(query) {
      assertScoped(query, 'store.rename')
      const result = await client.cloudSession.updateMany({
        where: { username: query.username, sessionKey: query.sessionKey },
        data: { title: normalizeTitle(query.title) || null, updatedAt: new Date() },
      })
      return result.count > 0
    },

    async remove(query) {
      assertScoped(query, 'store.remove')
      return client.$transaction(async (tx) => {
        await lockSession(tx, query)
        // 与正文一起删除，不能用事务外枚举得到的旧交互列表。
        await tx.kv.deleteMany({ where: {
          collection: 'genui', owner: query.username, payload: { path: ['sessionKey'], equals: query.sessionKey },
        } })
        await tx.cloudSessionEntry.deleteMany({ where: { username: query.username, sessionKey: query.sessionKey } })
        const result = await tx.cloudSession.deleteMany({ where: { username: query.username, sessionKey: query.sessionKey } })
        return result.count > 0
      })
    },

    async close() {
      // client 是借来的就别关：storage 还在用它存项目、作品、账号
      if (ownsClient) await client.$disconnect()
    },
  }
}

/**
 * 会话存储。**只有 PostgreSQL 一种**，所以这里没有分支 —— 保留这个工厂是为了
 * 让调用方不必关心 client 是借来的还是自己建的。
 */
export async function createSessionStore({ config, logger, client = null }) {
  return createPrismaStore({ config, logger, client })
}
