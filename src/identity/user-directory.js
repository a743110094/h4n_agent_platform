import { toUserSummary } from './user-store.js'

/**
 * 把业务记录里的账号 ID 批量解析成可安全展示的用户身份。
 *
 * 这一层刻意只返回公开摘要；调用方拿不到完整账号记录，也就不会误把邮箱、手机号
 * 或外部 ID 展开进普通业务响应。
 */
export function createUserDirectory({ users = null, logger = console } = {}) {
  async function resolve(ids, { missingLabel = '未知用户' } = {}) {
    const wanted = [...new Set(
      [...(ids || [])]
        .filter(id => typeof id === 'string' && id)
        .map(id => id.trim())
        .filter(Boolean),
    )]
    const found = new Map(wanted.map(id => [
      id,
      { id, displayName: missingLabel, avatarUrl: '' },
    ]))
    if (!wanted.length || !users) return found

    try {
      const records = users.getMany
        ? await users.getMany(wanted)
        : (await Promise.all(wanted.map(id => users.get(id)))).filter(Boolean)
      for (const record of records || []) {
        const summary = toUserSummary(record)
        if (summary?.id && found.has(summary.id)) found.set(summary.id, summary)
      }
    } catch (error) {
      // 不允许把批量 ID 写进日志：一次列表查询会顺带泄露整页账号标识。
      logger.warn?.('用户身份批量解析失败，使用安全缺失标签', { err: error?.message })
    }
    return found
  }

  async function resolveOne(id, options = {}) {
    const found = await resolve([id], options)
    return found.get(id) || { id: id || '', displayName: options.missingLabel || '未知用户', avatarUrl: '' }
  }

  return { resolve, resolveOne }
}
