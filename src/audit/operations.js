/**
 * 管理操作审计：**谁把谁的什么东西改成了什么**。
 *
 * ── 写入点在哪，为什么 ──────────────────────────────────────────────────
 *
 * 写在这里（`record`），由 user-store / group-store 在**它们自己那次变更成功之后**
 * 调用，而不是在 HTTP 路由里调用。区别在于：
 *
 *   - 路由层拿不到"改之前是什么"。`users.setRole()` 内部才看得到旧记录，
 *     路由要先读一遍再改，中间那一刻有并发窗口，记下来的 before 可能不是真的 before。
 *   - 批量操作（删分组时把一批人退回无分组、改分组时一个人一个人改）只有 store
 *     才知道"到底动了哪些对象"。在路由里记，就得让路由去猜。
 *
 * 失败不写：这些 store 方法在失败时抛错或回 null，调用方（`record` 之后的那一行）
 * 根本走不到。
 *
 * ── 一条记录回答的问题 ──────────────────────────────────────────────────
 *
 * "2026-12-14 16:20，liruixin 把 zhangsan 的角色从 user 改成 admin"
 * 拆成列就是 operator / object / action / before / after / created_at。
 * 因此这五个维度各自可筛、可索引（见 schema 的四个索引）。
 *
 * ── 为什么 result 只有 success ──────────────────────────────────────────
 *
 * 契约里 result 是"这次操作的结果"。今天只有成功的变更会走到这里 ——
 * 失败的请求在鉴权、校验或存储层就被挡回去了，而那三类失败已经有
 * ap_audit_event 记着（"谁调了哪个接口、结果如何"）。这一层刻意**不**记失败：
 * 一张混着"想改"和"改了"的表，读的人必须逐行看 result 才知道哪些是真发生了。
 */
import { sanitizeFields } from './sanitize.js'
import { normalizePage } from './query.js'

/** 对象类型与动作的白名单。与前端契约一一对应，拼错要当场发现 */
export const OBJECT_TYPES = ['account', 'account_profile', 'account_role', 'account_status', 'account_group', 'group_quota']
export const ACTIONS = ['profile_change', 'role_change', 'disable', 'enable', 'group_change', 'quota_change']

/** 一列最多多长（与 schema.prisma 的 @db.VarChar 对齐） */
const WIDTH = { operatorId: 64, operatorName: 128, objectType: 32, objectId: 128, objectName: 255, action: 32, result: 16 }

const clip = (value, max) => {
  const text = String(value ?? '')
  return text.length <= max ? text : text.slice(0, max)
}

/**
 * @param {object} params
 * @param {import('@prisma/client').PrismaClient} params.client
 * @param {object} [params.logger] 只用于"写失败"的告警
 */
export function createAdminAuditStore({ client, logger = console }) {
  if (!client?.adminAuditOperation) throw new Error('createAdminAuditStore 需要 Prisma adminAuditOperation model')

  /**
   * 记一行。**永不抛** —— 与 usage.record 同一个理由：审计写失败（库抖了一下）
   * 不该让一次已经成功的变更变成一条错误。代价是那一行记录不见了，
   * 而那比"管理员改成功了却看到报错、再改一次"轻得多。
   *
   * ⚠️ 与 usage.record 不同的是：这里**要 await**。审计的意义是"事后能查"，
   * 一次变更的响应都发出去了、记录却还没落库，进程这时被 kill 就永久丢了这一笔。
   * 它只是一条 INSERT，加在变更之后，对时延的影响是一次库往返。
   *
   * @returns {Promise<boolean>} 写没写进去（调用方一般不看，测试会看）
   */
  async function record({
    operatorId, operatorName = '', objectType, objectId, objectName = '', action,
    result = 'success', before = null, after = null,
  }) {
    if (!OBJECT_TYPES.includes(objectType)) {
      logger.warn?.('审计记录的对象类型不在白名单里，已忽略', { objectType, action })
      return false
    }
    if (!ACTIONS.includes(action)) {
      logger.warn?.('审计记录的动作不在白名单里，已忽略', { action })
      return false
    }
    try {
      await client.adminAuditOperation.create({
        data: {
          operatorId: clip(operatorId, WIDTH.operatorId),
          operatorName: clip(operatorName || operatorId, WIDTH.operatorName),
          objectType,
          objectId: clip(objectId, WIDTH.objectId),
          objectName: clip(objectName || objectId, WIDTH.objectName),
          action,
          result: clip(result, WIDTH.result),
          before: sanitizeFields(before) ?? undefined,
          after: sanitizeFields(after) ?? undefined,
        },
      })
      return true
    } catch (error) {
      logger.warn?.('审计记录写入失败，变更本身已生效', {
        objectType, objectId, action, err: error?.message,
      })
      return false
    }
  }

  return {
    record,

    /**
     * 列表。**不含 before / after** —— 那两列是详情才需要的，
     * 而一页 100 行每行带两份快照，响应体会比它回答的问题大一个数量级。
     *
     * @param {object} query
     * @param {string} [query.operator]   操作者关键字（username 或显示名，子串）
     * @param {string} [query.objectType] 白名单枚举（空 = 不限）
     * @param {string} [query.object]     对象关键字（id 或名称，子串）
     * @param {string} [query.action]     白名单枚举（空 = 不限）
     * @param {Date|null} [query.start]   含
     * @param {Date|null} [query.end]     含
     */
    async page({ operator = '', objectType = '', object = '', action = '', start = null, end = null, page, pageSize } = {}) {
      /**
       * 没传分页参数时按默认（第 1 页、20 条）。**在 store 里兜底而不是只靠路由**：
       * 内部调用方（脚本、将来的导出任务）拿不到 URL，而少传一个 page
       * 让整个查询炸在 `page.skip` 上是最没必要的一种失败。
       */
      const paging = page || normalizePage({ page, pageSize })
      // operator 与 object 各自是一个 OR 组，两组之间必须 AND：
      // 都是顶层 OR 键的话后者会覆盖前者（同一个 key），筛选就悄悄丢了。
      const and = []
      if (operator) {
        and.push({
          OR: [
            { operatorId: { contains: operator, mode: 'insensitive' } },
            { operatorName: { contains: operator, mode: 'insensitive' } },
          ],
        })
      }
      if (object) {
        and.push({
          OR: [
            { objectId: { contains: object, mode: 'insensitive' } },
            { objectName: { contains: object, mode: 'insensitive' } },
          ],
        })
      }
      const where = {
        ...(objectType ? { objectType } : {}),
        ...(action ? { action } : {}),
        ...(start || end ? {
          createdAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) },
        } : {}),
        ...(and.length ? { AND: and } : {}),
      }
      /**
       * 计数与取页**并行**：两者用同一个 where，互相不依赖。
       * 串行的话，一个 100 行的页面要多等一次 COUNT 的往返。
       */
      const [total, rows] = await Promise.all([
        client.adminAuditOperation.count({ where }),
        client.adminAuditOperation.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: paging.skip,
          take: paging.take,
        }),
      ])
      return { total, rows: rows.map(toListItem) }
    },

    /** 详情。带 before / after —— 那是"改成了什么"的全部内容 */
    async get(id) {
      /**
       * 主键是 BIGSERIAL：Prisma 要 BigInt（或整数），而路径上拿到的是字符串。
       * 非数字直接回 null（= 404），不让一个 `abc` 走到 Prisma 那里变成 500 ——
       * 那是"记录不存在"，不是"服务器出错"。
       */
      const text = String(id ?? '')
      if (!/^\d{1,19}$/.test(text)) return null
      const row = await client.adminAuditOperation.findUnique({ where: { id: BigInt(text) } })
      return row ? { ...toListItem(row), before: row.before ?? null, after: row.after ?? null } : null
    },
  }
}

/**
 * 行 → 列表项。字段名按契约（camelCase），id 转成字符串：
 * BigInt 直接进 JSON.stringify 会抛，而前端拿它只当标识用。
 */
export function toListItem(row) {
  return {
    id: String(row.id),
    operatorId: row.operatorId,
    operatorName: row.operatorName || row.operatorId,
    objectType: row.objectType,
    objectId: row.objectId,
    objectName: row.objectName || row.objectId,
    action: row.action,
    result: row.result || 'success',
    createdAt: asIso(row.createdAt),
  }
}

/** 时间一律 ISO8601 UTC 字符串。库回的是 Date；假存储可能回字符串 */
export function asIso(value) {
  if (!value) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}
