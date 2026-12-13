/**
 * agent 的路由：建、查、改、删，以及读某一版。
 *
 * 与 ./routes/projects.js 同一个契约：回 true 表示这条请求我接了。
 *
 * 与项目不同的一点是**版本**：PATCH 必须带客户端读到的 `version`，
 * 不带就 400，版本对不上就 409 并回当前版本号 —— 别让前端自己猜"是谁赢了"。
 */
import { Errors } from '../../errors.js'
import { VersionConflictError, validateMcpServerIds } from '../../agents/store.js'

export function createAgentRoutes({ agents, config, mcp, diagnostics, runService, logger }) {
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
    if (url.pathname !== '/v1/agents' && !url.pathname.startsWith('/v1/agents/')) return false
    if (!agents?.enabled) throw Errors.notFound('本部署未启用 agent 功能（AGENTS_ENABLED=0）')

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
      return sendJson(res, 200, {
        agents: cards.map(({ connectorIds = [], skillIds = [], knowledgeBaseIds = [], ...card }) => ({
          ...card, author: username, usageCount: count(card.id),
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
    if (rest.includes('/')) throw Errors.notFound('没有这个接口')
    const agentId = rest

    if (req.method === 'GET') {
      const version = url.searchParams.get('version')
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
