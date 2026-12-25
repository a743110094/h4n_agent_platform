/**
 * agent 的路由：建、查、改、删，以及读某一版。
 *
 * 与 ./routes/projects.js 同一个契约：回 true 表示这条请求我接了。
 *
 * 与项目不同的一点是**版本**：PATCH 必须带客户端读到的 `version`，
 * 不带就 400，版本对不上就 409 并回当前版本号 —— 别让前端自己猜"是谁赢了"。
 */
import { readWelcomeDesign } from '../../../shared/welcome-design.js'
import { Errors } from '../../errors.js'
import { VersionConflictError, validateMcpServerIds } from '../../agents/store.js'
import { createUserDirectory } from '../../identity/user-directory.js'

const preset = {
  id: '', sourceAgentId: '', author: '平台', name: '通用智能体', domain: '日常办公',
  tags: ['内容整理', '写作', '任务拆解'], description: '把零散信息整理成清晰的文稿、待办或行动建议。',
  taskExample: '把这段会议纪要整理成行动清单，列出负责人和待确认事项。', createdAt: null, currentVersion: 0,
}

// Explicitly allowlist display fields even on the single-card chat endpoint.
function marketSummary({ id, sourceAgentId, author, name, domain, tags, description, taskExample, createdAt, currentVersion, featured, welcomeDesign }) {
  const design = readWelcomeDesign(welcomeDesign)
  return { id, sourceAgentId, author, name, domain, tags, description, taskExample, createdAt, currentVersion, featured: featured === true,
    ...(design && { welcomeDesign: design }) }
}

const platformIdentity = { id: '', displayName: '平台', avatarUrl: '' }

export function createAgentRoutes({
  agents, config, users, userDirectory = null, mcp, diagnostics, runService, logger,
}) {
  const directory = userDirectory || createUserDirectory({ users, logger })

  async function withAuthorIdentity(cards) {
    const ids = cards.filter(card => card.id !== '').map(card => card.author)
    const found = await directory.resolve(ids)
    return cards.map(card => ({
      ...card,
      authorIdentity: card.id === ''
        ? { ...platformIdentity }
        : found.get(card.author) || { id: card.author || '', displayName: '未知用户', avatarUrl: '' },
    }))
  }

  async function optional(label, load, fallback) {
    try { return await load() } catch {
      logger?.warn?.(`Agent card ${label} unavailable`)
      return fallback
    }
  }
  async function bindings(username, ids) {
    if (ids === undefined) return undefined
    const selected = validateMcpServerIds(ids)
    if (selected.length) {
      const available = new Set((mcp ? await mcp.listAvailable({ username }) : []).map(entry => entry.id))
      if (selected.some(id => !available.has(id))) throw new Error('所选 MCP 服务不存在或未启用')
    }
    return selected
  }

  return async function handle({ req, res, url, subject, sendJson, readJsonBody }) {
    const market = url.pathname === '/v1/agent-market'
    const featuredRoute = url.pathname === '/v1/admin/agent-market/featured'
    if (!market && !featuredRoute && url.pathname !== '/v1/agents' && !url.pathname.startsWith('/v1/agents/')) return false
    if (!agents?.enabled) throw Errors.notFound('本部署未启用 agent 功能（AGENTS_ENABLED=0）')

    if (featuredRoute) {
      if ((await users?.get(subject.username))?.role !== 'admin') throw Errors.forbidden('需要管理员权限')
      if (req.method !== 'PATCH') throw Errors.notFound('没有这个接口')
      const body = await readJsonBody(req, config.limits.bodyLimitBytes)
      if (typeof body?.id !== 'string' || typeof body.featured !== 'boolean') throw Errors.badRequest('缺少有效的 id 或 featured')
      await agents.setMarketFeatured({ id: body.id, featured: body.featured })
      return sendJson(res, 200, { ok: true })
    }
    if (market) {
      if (req.method !== 'GET') throw Errors.notFound('没有这个接口')
      const [published, featured, usage] = await Promise.all([
        agents.listMarket(), agents.presetFeatured(),
        optional('counts', () => diagnostics?.agentUsageCounts(subject.username), null),
      ])
      const cards = [{ ...preset, featured }, ...published.map(marketSummary)]
      const attributed = await withAuthorIdentity(cards)
      const hot = await optional('ranking', () => diagnostics?.hotMarketIds(cards.map(card => card.id)), null)
      const now = Date.now()
      return sendJson(res, 200, {
        agents: attributed.map(card => ({ ...card, usageCount: usage ? usage.counts.get(card.id) ?? 0 : null,
          hot: hot?.has(card.id) ?? false, isMine: card.id !== '' && card.author === subject.username,
          isNew: card.id !== '' && Number.isFinite(card.createdAt) && card.createdAt <= now && now - card.createdAt <= 14 * 86400000,
        })), usageHistoryPartial: usage?.usageHistoryPartial ?? false,
      })
    }

    if (req.method === 'GET' && url.pathname === '/v1/agents/access') {
      const status = await agents.accessStatus({ username: subject.username, agentId: url.searchParams.get('agentId') })
      return sendJson(res, 200, { status })
    }

    if (req.method === 'GET' && url.pathname === '/v1/agents') {
      const { username } = subject
      const cards = await agents.list({ username, includeArchived: url.searchParams.get('includeArchived') === '1' })
      const [usage, connectors, skills] = await Promise.all([
        optional('counts', () => diagnostics?.agentUsageCounts?.(username), null),
        cards.some(card => card.connectorIds?.length)
          ? optional('connectors', () => mcp?.listAvailable({ username }), null) : [],
        cards.some(card => card.skillIds?.length)
          ? optional('skills', () => runService?.listSkills({ username }), null) : [],
      ])
      const connectorNames = connectors && new Map(connectors.map(({ id, name }) => [id, name]))
      const skillNames = skills && new Map(skills.map(({ name, displayName }) => [name, displayName || name]))
      const names = (ids, catalog) => !catalog && ids.length ? null : ids.map(id => catalog.get(id)).filter(name => typeof name === 'string' && name.length)
      const count = id => usage ? usage.counts.get(id) ?? 0 : null
      const attributed = await withAuthorIdentity(cards.map(card => ({ ...card, author: username })))
      return sendJson(res, 200, {
        agents: attributed.map(({ connectorIds = [], skillIds = [], knowledgeBaseIds = [], ...card }) => ({
          ...card, usageCount: count(card.id),
          resources: { connectors: names(connectorIds, connectorNames), skills: names(skillIds, skillNames), knowledgeBaseIds },
        })),
        presetUsageCount: count(''), usageHistoryPartial: usage?.usageHistoryPartial ?? false,
      })
    }

    if (req.method === 'POST' && url.pathname === '/v1/agents') {
      const body = await readJsonBody(req, config.limits.bodyLimitBytes)
      try {
        const agent = await agents.create({
          username: subject.username,
          name: body.name,
          domain: body.domain,
          tags: body.tags,
          description: body.description,
          systemPrompt: body.systemPrompt,
          skills: body.skills,
          tools: body.tools,
          mcpServerIds: await bindings(subject.username, body.mcpServerIds),
          starterPrompts: body.starterPrompts,
          welcomeWords: body.welcomeWords,
          welcomeDesign: body.welcomeDesign,
          knowledgeBaseIds: body.knowledgeBaseIds,
        })
        return sendJson(res, 201, { ok: true, agent })
      } catch (error) {
        throw Errors.badRequest(error.message)
      }
    }

    /**
     * `/v1/agents/:id` 与 `/v1/agents/:id/versions/:n`。
     * 版本号走 query（`?version=3`）而不是路径：列表与历史都要用到 id，
     * 两种形状混在一条路径里只会多一段解析。
     */
    const rest = decodeURIComponent(url.pathname.slice('/v1/agents/'.length) || '')
    const publication = /^([^/]+)\/publication$/.exec(rest)
    if (publication && ['POST', 'DELETE'].includes(req.method)) {
      // Both mutations verify the source head in this authenticated owner's store.
      const owner = { username: subject.username, agentId: publication[1] }
      if (req.method === 'POST') {
        const body = await readJsonBody(req, config.limits.bodyLimitBytes)
        await agents.publish({ ...owner, version: body?.version })
      } else await agents.unpublish(owner)
      return sendJson(res, 200, { ok: true })
    }
    if (rest.includes('/')) throw Errors.notFound('没有这个接口')
    const agentId = rest

    if (req.method === 'GET') {
      const version = url.searchParams.get('version')
      if (agentId.startsWith('market_')) {
        const card = (await agents.listMarket()).find(row => row.id === agentId)
        if (!card || (version && Number(version) !== card.currentVersion)) throw Errors.notFound('市场版本不存在')
        const [attributed] = await withAuthorIdentity([marketSummary(card)])
        return sendJson(res, 200, { agent: attributed })
      }
      const found = await agents.get({ username: subject.username, agentId, version })
      if (!found) throw Errors.notFound('agent 不存在')
      if (!found.content) throw Errors.notFound(`这个 agent 的第 ${found.version} 版已被清理`)
      return sendJson(res, 200, { agent: { ...found.head, ...found.content } })
    }

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req, config.limits.bodyLimitBytes)
      try {
        // 逐字段取：写成 {...body} 的话，请求体里塞一个 username 就能改归属
        const updated = await agents.update({
          username: subject.username,
          agentId,
          expectedVersion: body.version,
          name: body.name,
          domain: body.domain,
          tags: body.tags,
          description: body.description,
          systemPrompt: body.systemPrompt,
          skills: body.skills,
          tools: body.tools,
          mcpServerIds: await bindings(subject.username, body.mcpServerIds),
          starterPrompts: body.starterPrompts,
          welcomeWords: body.welcomeWords,
          welcomeDesign: body.welcomeDesign,
          knowledgeBaseIds: body.knowledgeBaseIds,
          archived: body.archived,
        })
        if (!updated) throw Errors.notFound('agent 不存在')
        return sendJson(res, 200, { ok: true, agent: { ...updated, ...updated.content } })
      } catch (error) {
        if (error instanceof VersionConflictError) {
          throw Errors.conflict(error.message, { currentVersion: error.currentVersion })
        }
        throw Errors.badRequest(error.message)
      }
    }

    if (req.method === 'DELETE') {
      const removed = await agents.remove({ username: subject.username, agentId })
      if (!removed) throw Errors.notFound('agent 不存在')
      // 引用它的会话不在这里改：会话上的 agentId 悬空时，run 会退回通用 agent。
      // 在删这一侧跨表写会话，等于让一个存储去改另一个存储的记录。
      return sendJson(res, 200, { ok: true })
    }

    throw Errors.notFound('没有这个接口')
  }
}
