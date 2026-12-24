/**
 * Agent profile：一份"带专长的助手"定义。
 *
 * ── 它解决什么 ──────────────────────────────────────────────────────────
 *
 * 项目解决"同一个项目里不用重复交代背景"，agent 解决"同一个**角色**不用重复交代
 * 身份与纪律"。问数助手、写作助手、运维助手的区别不在会话，而在这三样：
 *
 *   systemPrompt  它是谁、守什么规矩
 *   skills        它带哪些技能（技能名白名单，空 = 不带）
 *   tools         它可用的工具（白名单，只能**收窄**，不能放权）
 *
 * 会话只是挑一个来用（会话元数据上的 agentId），空 = 通用 agent。
 *
 * ── 版本：历史 + 乐观锁 ────────────────────────────────────────────────
 *
 * 每次保存都是一份**新快照**，不覆盖旧内容：
 *
 *   ap_kv(collection=agents)          id=<agentId>              头记录：currentVersion 与元信息
 *   ap_kv(collection=agent_versions)  id=<agentId>@<version>    每一版的完整快照
 *
 * 编辑必须带上 `version`（客户端读到的哪一版）。与头记录不一致时返回 409 ——
 * 两个标签页同时改，后提交的不该静默赢掉。
 *
 * 并发靠 `map.update(id, fn)`：它在事务里带行锁读改写，比较与递增在同一个事务内完成。
 * 写快照放在事务之后、且**在头记录已经赢下 CAS 之后**才写 —— 反过来的话，
 * 输的那次会留下一版版本号相同、内容不同的孤儿快照。
 *
 * ── 为什么按 username 隔离 ─────────────────────────────────────────────
 *
 * 与项目一致：所有存储按 username 强隔离（隔离契约 #4）。做共享要先有权限层。
 */
import { randomUUID } from 'node:crypto'

import { readWelcomeDesign, validateWelcomeDesign } from '../../shared/welcome-design.js'
import { checkAvatarPng } from './welcome-avatar.js'
import { Errors } from '../errors.js'
import { assertSegment } from '../persistence/paths.js'
import { createStorage, requireStorage } from '../persistence/storage.js'

const NAME_MAX = 60
const DESCRIPTION_MAX = 500
const SYSTEM_PROMPT_MAX = 8000
const SKILLS_MAX = 50
const TOOLS_MAX = 50
/** 最多留这么多版。够回滚，又不会把 KV 表撑成日志库 */
const MAX_VERSIONS = 30

const HEADS = 'agents'
const VERSIONS = 'agent_versions'

/** 乐观锁冲突。上层据此回 409，别让调用方去猜错误文案 */
export class VersionConflictError extends Error {
  constructor(currentVersion) {
    super('这个 agent 已被别处修改，请刷新后重试')
    this.name = 'VersionConflictError'
    this.code = 'version_conflict'
    this.currentVersion = currentVersion
  }
}

function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
}

function cleanText(text, max) {
  return String(text || '').replace(/\r\n/g, '\n').trim().slice(0, max)
}

/**
 * 名字白名单。只校验形状 —— 这些名字**是否真的存在**由 http 层拿技能清单
 * 与工具清单核对（stores 不该知道平台上有哪些技能）。
 */
function cleanNames(list, max) {
  if (!Array.isArray(list)) return []
  return [...new Set(list.map((item) => String(item || '').trim()).filter(Boolean))].slice(0, max)
}

export function validateMcpServerIds(ids) {
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error('mcpServerIds 必须是由不重复的有效 MCP ID 组成的数组')
  }
  return [...ids]
}

function newAgentId() {
  return `a_${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

const versionKey = (agentId, version) => `${agentId}@${version}`

// Keep filter metadata ID-only, including when projecting older snapshots.
function canonicalIds(ids) {
  if (!Array.isArray(ids)) return []
  return [...new Set(ids.filter(id => typeof id === 'string').map(id => id.trim()).filter(Boolean))]
}

function cardFields(content) {
  const fields = {}
  if (content.domain !== undefined) fields.domain = content.domain
  if (content.tags !== undefined) fields.tags = content.tags
  if (content.starterPrompts !== undefined) fields.taskExample = content.starterPrompts[0] ?? ''
  if (content.mcpServerIds !== undefined) {
    fields.connectorIds = canonicalIds(content.mcpServerIds)
    fields.connectorCount = fields.connectorIds.length
  }
  if (content.skills !== undefined) fields.skillIds = canonicalIds(content.skills)
  if (content.knowledgeBaseIds !== undefined) fields.knowledgeBaseIds = canonicalIds(content.knowledgeBaseIds)
  return fields
}

function toPublic(head) {
  if (!head) return null
  return {
    id: head.id,
    name: head.name || '',
    description: head.description || '',
    currentVersion: head.currentVersion || 1,
    archived: Boolean(head.archived),
    createdAt: head.createdAt || 0,
    updatedAt: head.updatedAt || 0,
  }
}

function toContent(agentId, snapshot) {
  if (!snapshot) return null
  return {
    id: agentId,
    name: snapshot.name || '',
    description: snapshot.description || '',
    domain: snapshot.domain ?? '',
    tags: snapshot.tags ?? [],
    systemPrompt: snapshot.systemPrompt || '',
    starterPrompts: snapshot.starterPrompts ?? [],
    welcomeWords: snapshot.welcomeWords ?? '',
    welcomeDesign: readWelcomeDesign(snapshot.welcomeDesign),
    knowledgeBaseIds: snapshot.knowledgeBaseIds ?? [],
    skills: snapshot.skills || [],
    tools: snapshot.tools || [],
    mcpServerIds: snapshot.mcpServerIds ?? [],
    version: snapshot.version || 1,
    createdAt: snapshot.createdAt || 0,
  }
}

/** 把 patch 里认识的字段清洗成快照字段。undefined = 没改 */
function cleanContent(patch) {
  const out = {}
  if (patch.name !== undefined) {
    const clean = cleanName(patch.name)
    if (!clean) throw new Error('agent 名不能为空')
    out.name = clean
  }
  if (patch.domain !== undefined) {
    if (typeof patch.domain !== 'string' || [...patch.domain.trim()].length > 24) throw new Error('领域必须是最多 24 字的文本')
    out.domain = patch.domain.trim()
  }
  if (patch.tags !== undefined) {
    if (!Array.isArray(patch.tags) || patch.tags.length > 5 || !patch.tags.every(tag => typeof tag === 'string' && tag.trim() && [...tag.trim()].length <= 12)) {
      throw new Error('标签最多 5 个，每个必须是最多 12 字的非空文本')
    }
    out.tags = patch.tags.map(tag => tag.trim())
  }
  if (patch.description !== undefined) out.description = cleanText(patch.description, DESCRIPTION_MAX)
  if (patch.systemPrompt !== undefined) out.systemPrompt = cleanText(patch.systemPrompt, SYSTEM_PROMPT_MAX)
  for (const key of ['starterPrompts', 'knowledgeBaseIds']) {
    const list = patch[key]
    if (list === undefined) continue
    if (!Array.isArray(list) || !list.every(item => typeof item === 'string' && item.trim())) {
      throw new Error(key + ' 必须是非空字符串组成的数组')
    }
    if (key === 'starterPrompts' && list.length > 5) throw new Error('起始提示词最多 5 条')
    out[key] = list
  }
  if (patch.welcomeDesign !== undefined) {
    out.welcomeDesign = validateWelcomeDesign(patch.welcomeDesign)
    const avatar = out.welcomeDesign?.avatar
    if (avatar?.type === 'image') checkAvatarPng(avatar.data)
  }
  if (patch.welcomeWords !== undefined) {
    if (typeof patch.welcomeWords !== 'string' || [...patch.welcomeWords].length > 200) {
      throw new Error('欢迎语必须是最多 200 字的文本')
    }
    out.welcomeWords = patch.welcomeWords
  }
  if (patch.skills !== undefined) out.skills = cleanNames(patch.skills, SKILLS_MAX)
  if (patch.tools !== undefined) out.tools = cleanNames(patch.tools, TOOLS_MAX)
  if (patch.mcpServerIds !== undefined) out.mcpServerIds = validateMcpServerIds(patch.mcpServerIds)
  return out
}

/**
 * @param {object} params
 * @param {object} params.storage 结构化存储后端（mysql | postgres），见 src/persistence/storage.js
 */
export function createAgentStore({ config, storage, logger = console }) {
  requireStorage(storage, 'createAgentStore')
  const currentConfig = () => config.runtime?.configSnapshot() ?? config
  const isEnabled = () => currentConfig().agents?.enabled !== false

  const market = storage.globalMap('agent_market')
  const settings = storage.globalMap('agent_market_settings')
  const missing = () => Errors.notFound('市场智能体不存在或已下架')

  function sourceId(agentId) {
    if (typeof agentId !== 'string' || !/^a_[a-f0-9]{12}$/.test(agentId)) throw Errors.badRequest('无效的原智能体 ID')
    return agentId
  }

  function marketSummary(row) {
    const { name, description, domain, tags, starterPrompts, version } = row.snapshot
    const welcomeDesign = readWelcomeDesign(row.snapshot.welcomeDesign)
    return { id: `market_${row.sourceAgentId}`, sourceAgentId: row.sourceAgentId, author: row.author,
      ...(welcomeDesign && { welcomeDesign }),
      name, description, domain, tags, taskExample: starterPrompts[0] || '', createdAt: row.createdAt,
      currentVersion: version, featured: row.featured === true }
  }

  function map(username, collection = HEADS) {
    assertSegment(username, 'username')
    return storage.mapFor(collection, username)
  }

  async function readSnapshot(username, agentId, version) {
    return toContent(agentId, await map(username, VERSIONS).get(versionKey(agentId, version)))
  }

  /**
   * 头记录 + 某版内容。`version` 省略取当前版本；版本已被清理时 `content` 为 null。
   *
   * 写成独立函数而不是对象方法：`resolveForRun` 要用它，而靠 `this` 的话，
   * 调用方一旦解构（`const { resolveForRun } = agents`）就会断。
   */
  async function getAgent({ username, agentId, version }) {
    if (!agentId) return null
    const id = assertSegment(agentId, 'agentId')
    const head = await map(username).get(id)
    if (!head) return null
    const wanted = Number(version) || head.currentVersion || 1
    return { head: toPublic(head), content: await readSnapshot(username, id, wanted), version: wanted }
  }

  /** 超出的旧版本从最旧的开始删。失败只记日志 —— 多留几版不影响正确性 */
  async function pruneVersions(username, agentId, currentVersion) {
    const versions = map(username, VERSIONS)
    for (let v = currentVersion - MAX_VERSIONS; v >= 1 && v > 0; v -= 1) {
      await versions.delete(versionKey(agentId, v)).catch((error) => {
        logger.warn?.('旧版本清理失败', { username, agentId, version: v, err: error?.message })
      })
    }
  }

  return {
    get enabled() { return isEnabled() },

    async accessStatus({ username, agentId }) {
      if (!/^(market_)?a_[a-f0-9]{12}$/.test(agentId)) return 'invalid'
      if (agentId.startsWith('market_')) {
        const row = await market.get(agentId)
        if (!row || row.removed) return 'missing'
        return row.snapshot ? 'available' : 'offline'
      }
      const head = await map(username).get(agentId)
      if (head) return head.archived ? 'archived' : 'available'
      return await storage.hasAgentHead(agentId) ? 'private' : 'missing'
    },

    async withMigration({ username, expectedRevision }, write) {
      if (!storage.client) return write(this, false)
      return storage.client.$transaction(async tx => {
        if (expectedRevision !== undefined) {
          const [row] = await tx.$queryRaw`SELECT version FROM mcp_catalog_revision WHERE id = 1 FOR SHARE`
          if (row?.version !== expectedRevision) throw Errors.conflict('连接器版本已变化')
        }
        await tx.$queryRaw`SELECT id FROM ap_kv WHERE collection = ${HEADS} AND owner = ${username} ORDER BY id FOR SHARE`
        const scoped = await createStorage({ config, logger, client: tx })
        return write(createAgentStore({ config, logger, storage: scoped }), true)
      })
    },

    async publish({ username, agentId, version }) {
      const id = sourceId(agentId)
      if (!Number.isSafeInteger(version) || version < 1) throw Errors.badRequest('发布必须指定有效版本号')
      const found = await getAgent({ username, agentId: id, version })
      if (!found) throw missing()
      if (found.head.currentVersion !== version) throw Errors.conflict('草稿版本已变更', { version: found.head.currentVersion })
      if (!found.content || found.content.version !== version) throw Errors.conflict('版本快照不可用，请刷新后重试')
      const key = `market_${id}`
      await market.putIfAbsent(key, { author: username, sourceAgentId: id })
      const row = await market.update(key, current => {
        if (current.author !== username) throw Errors.conflict('市场 ID 已被占用')
        if (current.removed) throw missing()
        if (current.snapshot?.version > version) throw Errors.conflict('市场已有更新版本')
        return { ...current, createdAt: found.head.createdAt,
          snapshot: { ...found.content, id: key, knowledgeBaseIds: [] } }
      })
      if (!row) throw missing()
      return marketSummary(row)
    },

    async unpublish({ username, agentId }) {
      const id = sourceId(agentId)
      if (!await map(username).get(id)) throw missing()
      const row = await market.update(`market_${id}`, current => {
        if (current.author !== username || !current.snapshot) throw missing()
        return { author: username, sourceAgentId: id }
      })
      if (!row) throw missing()
      return true
    },

    async listMarket() {
      return (await market.all()).filter(row => row.snapshot).map(marketSummary)
    },

    /**
     * 内嵌对话用的市场快照。
     *
     * 与 `resolveForRun` 相反：这里**不降级**。拿不到就是拿不到 ——
     * 内嵌页必须明确报错，悄悄按通用智能体跑等于骗人。
     */
    async marketContent({ agentId, version }) {
      if (typeof agentId !== 'string' || !/^market_a_[a-f0-9]{12}$/.test(agentId)) throw Errors.badRequest('无效的市场 ID')
      const row = await market.get(agentId)
      if (!row?.snapshot) throw missing()
      if (version && version !== row.snapshot.version) throw Errors.conflict('会话所用的市场版本已替换，请开始新会话')
      return row.snapshot
    },

    async presetFeatured() { return (await settings.get('preset'))?.featured === true },

    async setMarketFeatured({ id, featured }) {
      if (typeof featured !== 'boolean') throw Errors.badRequest('featured 必须是布尔值')
      if (id === '') await settings.put('preset', { featured })
      else {
        if (typeof id !== 'string' || !/^market_a_[a-f0-9]{12}$/.test(id)) throw Errors.badRequest('无效的市场 ID')
        const row = await market.update(id, current => {
          if (!current.snapshot) throw missing()
          return { ...current, featured }
        })
        if (!row) throw missing()
      }
      return { id, featured }
    },

    async create({ username, name, domain = '', tags = [], description = '', systemPrompt = '', skills = [], tools = [], mcpServerIds = [], starterPrompts = [], welcomeWords = '', welcomeDesign, knowledgeBaseIds = [] }) {
      const content = cleanContent({ name, domain, tags, description, systemPrompt, skills, tools, mcpServerIds, starterPrompts, welcomeWords, welcomeDesign, knowledgeBaseIds })
      if (!content.name) throw new Error('agent 名不能为空')
      const now = Date.now()
      const head = {
        id: newAgentId(),
        name: content.name,
        description: content.description || '',
        ...cardFields(content),
        currentVersion: 1,
        archived: false,
        createdAt: now,
        updatedAt: now,
      }
      const snapshot = { ...content, version: 1, createdAt: now }
      // 先快照后头：中途崩掉只留下一个孤儿快照，不会留下指向空版本的头
      await map(username, VERSIONS).put(versionKey(head.id, 1), snapshot)
      await map(username).put(head.id, head)
      return { ...toPublic(head), ...toContent(head.id, snapshot) }
    },

    /** 头记录列表，不含内容 */
    async list({ username, includeArchived = false } = {}) {
      const all = await map(username).all()
      const visible = all
        .filter((head) => includeArchived || !head.archived)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      return Promise.all(visible.map(async head => {
        const summary = toPublic(head)
        const { domain, tags, taskExample, connectorCount, connectorIds, skillIds, knowledgeBaseIds } = head
        const card = { domain, tags, taskExample, connectorCount, connectorIds, skillIds, knowledgeBaseIds }
        if (Object.values(card).every(value => value !== undefined)) return { ...summary, ...card }
        // Older heads lack card fields; project only the owner's current snapshot.
        const snapshot = await readSnapshot(username, head.id, summary.currentVersion)
        return { ...summary, ...cardFields(snapshot ?? toContent(head.id, {})) }
      }))
    },

    /** 头记录 + 某版内容。`version` 省略取当前版本；版本已被清理时 `content` 为 null */
    get: getAgent,
    validateContent: cleanContent,

    /**
     * 保存一版新的。`expectedVersion` 必填 —— 缺了就无法判断谁赢，
     * 而"不传就当覆盖"正是要消灭的行为。
     */
    async update({ username, agentId, expectedVersion, name, domain, tags, description, systemPrompt, skills, tools, mcpServerIds, starterPrompts, welcomeWords, welcomeDesign, knowledgeBaseIds, archived }) {
      const id = assertSegment(agentId, 'agentId')
      const want = Number(expectedVersion)
      if (!Number.isInteger(want) || want <= 0) {
        throw new Error('更新 agent 必须带上 version（客户端读到的版本号）')
      }

      const patch = cleanContent({ name, domain, tags, description, systemPrompt, skills, tools, mcpServerIds, starterPrompts, welcomeWords, welcomeDesign, knowledgeBaseIds })
      /** 只改归档时不开新版本：归档不是内容变更，否则 currentVersion 会变成"点过几次归档" */
      const contentChange = Object.keys(patch).length > 0

      /**
       * 第一步：在事务里比较版本并递增。
       *
       * 头记录在这里就地递增 —— 它同时是 CAS 的结果和"最新版本号"的唯一来源。
       * `conflictAt` 通过闭包带出来，因为 `update()` 的回调是同步的。
       */
      let priorHead
      let conflictAt = 0
      const head = await map(username).update(id, (current) => {
        const currentVersion = current.currentVersion || 1
        if (currentVersion !== want) {
          conflictAt = currentVersion
          return current
        }
        priorHead = current
        const next = { ...current, updatedAt: Date.now() }
        if (archived !== undefined) next.archived = Boolean(archived)
        if (contentChange) {
          Object.assign(next, cardFields(patch))
          next.currentVersion = want + 1
          if (patch.name !== undefined) next.name = patch.name
          if (patch.description !== undefined) next.description = patch.description
        }
        return next
      })
      if (!head) return null
      if (conflictAt) throw new VersionConflictError(conflictAt)
      if (!contentChange) return { ...toPublic(head), content: await readSnapshot(username, id, want) }

      /**
       * 第二步：写快照。此时头已经赢了 CAS，所以并发里只有一个执行到这里。
       * 写失败就把头回滚到 `want`，让下一次编辑能用同一个版本号重试 ——
       * 否则这一个 agent 会永久卡在"头指向一版不存在的快照"上。
       */
      const snapshot = { ...patch, version: want + 1, createdAt: Date.now() }
      // 名字/说明没在这次改，就对内保留旧值，否则快照会出现空名字
      if (snapshot.name === undefined) snapshot.name = head.name || ''
      if (snapshot.description === undefined) snapshot.description = head.description || ''
      // systemPrompt/skills/tools 没改时是**继承上一版**，不是清空
      const previous = await readSnapshot(username, id, want)
      for (const key of ['domain', 'tags', 'systemPrompt', 'skills', 'tools', 'mcpServerIds', 'starterPrompts', 'welcomeWords', 'welcomeDesign', 'knowledgeBaseIds']) {
        if (snapshot[key] === undefined && previous) snapshot[key] = previous[key]
      }
      if (snapshot.systemPrompt === undefined) snapshot.systemPrompt = ''
      if (snapshot.skills === undefined) snapshot.skills = []
      snapshot.mcpServerIds ??= []
      if (snapshot.tools === undefined) snapshot.tools = []
      try {
        await map(username, VERSIONS).put(versionKey(id, want + 1), snapshot)
      } catch (error) {
        await map(username).update(id, (current) => (
          current.currentVersion === want + 1 ? { ...priorHead, archived: current.archived } : current
        )).catch(() => {})
        throw error
      }
      await pruneVersions(username, id, want + 1)
      return { ...toPublic(head), content: toContent(id, snapshot) }
    },

    /** 删 agent 与它的所有快照，否则快照永远没人能访问到 */
    async remove({ username, agentId }) {
      const id = assertSegment(agentId, 'agentId')
      const head = await map(username).get(id)
      if (!head) return false
      // Reserve the ID even if never published: a publisher that already read the
      // private head must not resurrect the listing after deletion (or hijack old sessions).
      const tombstone = { sourceAgentId: id, author: username, removed: true }
      const key = `market_${id}`
      await market.putIfAbsent(key, tombstone)
      await market.update(key, current => current.author === username ? tombstone : current)
      const versions = map(username, VERSIONS)
      // 按 version 逐个删：快照的 key 是 `<id>@<n>`，而值里没有 key 本身，
      // 只有 1..currentVersion 这一段是真实存在的
      for (let v = 1; v <= (head.currentVersion || 1); v += 1) {
        await versions.delete(versionKey(id, v)).catch((error) => {
          logger.warn?.('版本快照删除失败', { username, agentId: id, version: v, err: error?.message })
        })
      }
      await map(username).delete(id)
      return true
    },

    /**
     * 给 run 装配用：拿到这一轮该用的快照。
     *
     * 返回 null = 按通用 agent 跑（没传 agentId、agent 已删、快照缺失、读取报错）。
     * 这些都是**降级**而不是报错：会话上的 agentId 可能是历史残留，因为
     * 它让整轮对话发不出去，代价远大于"这次它没有专长"。
     */
    async resolveForRun({ username, agentId, version }) {
      if (!agentId) return null
      if (String(agentId).startsWith('market_')) {
        assertSegment(username, 'username')
        const row = await market.get(agentId)
        if (!row?.snapshot) throw missing()
        if (version && version !== row.snapshot.version) throw Errors.conflict('会话所用的市场版本已替换，请开始新会话')
        return row.snapshot
      }
      try {
        const found = await getAgent({ username, agentId, version })
        if (!found) {
          logger.warn?.('会话引用的 agent 已不存在，按通用 agent 跑', { username, agentId })
          return null
        }
        if (found.content) return found.content
        logger.warn?.('agent 版本快照缺失，退回当前版本', { username, agentId, version: found.version })
        const current = await getAgent({ username, agentId })
        // The current prompt can stand in for a missing snapshot, not its network permissions.
        return current?.content ? { ...current.content, mcpServerIds: [] } : null
      } catch (error) {
        logger.warn?.('agent 读取失败，本轮按通用 agent 跑', { username, agentId, err: error?.message })
        return null
      }
    },
  }
}
