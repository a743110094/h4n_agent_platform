import { assertPublicHttpsUrl } from '../../mcp/validate.js'
import { Errors } from '../../errors.js'
import { McpVersionConflictError } from '../../mcp/store.js'

export function createMcpRoutes({ mcp, config }) {
  return async ({ req, res, url, subject, sendJson, readJsonBody }) => {
    if (!mcp?.enabled) return false
    if (req.method === 'GET' && url.pathname === '/v1/mcp/catalog') {
      sendJson(res, 200, { servers: await mcp.listAvailable({ username: subject.username }) })
      return true
    }
    if (req.method === 'POST' && url.pathname === '/v1/mcp/oauth/authorize') {
      if (!mcp.oauth) throw Errors.notFound('MCP OAuth 不可用')
      const body = await readJsonBody(req, config.limits.bodyLimitBytes)
      const entries = await mcp.loadForRun({ username: subject.username, ids: [body?.server] })
      const [server, entry] = Object.entries(entries)[0] ?? []
      if (!entry) throw Errors.notFound('无权访问该 MCP 服务器')
      try {
        sendJson(res, 200, await mcp.oauth.begin({ username: subject.username, server, serverUrl: entry.url }))
      } catch (error) { throw Errors.badRequest(error.message) }
      return true
    }
    return false
  }
}

export async function handleAdminConnectorGrants({ req, res, mcp, config, sendJson, readJsonBody }) {
  if (!mcp) throw Errors.notFound('连接器目录不可用')
  if (req.method === 'GET') sendJson(res, 200, { urls: await mcp.listGrants() })
  else if (req.method === 'POST' || req.method === 'DELETE') {
    const body = await readJsonBody(req, config.limits.bodyLimitBytes)
    let endpoint
    try { endpoint = assertPublicHttpsUrl(body?.url) } catch (error) { throw Errors.badRequest(error.message) }
    if (req.method === 'POST') await mcp.addGrant(endpoint)
    else await mcp.removeGrant(endpoint)
    sendJson(res, 200, { ok: true })
  } else throw Errors.notFound('没有这个接口')
  return true
}

// Dispatched by accountRoutes only after the database-backed admin role check.
export async function handleAdminMcp({
  req, res, username, mcp, config, sendJson, readJsonBody, userDirectory = null, allowOffline = false,
}) {
  if (!mcp || (!allowOffline && !mcp.enabled)) throw Errors.notFound('本部署未启用 MCP')
  async function withOwners(doc) {
    if (!userDirectory || !doc?.mcpServers) return doc
    const identities = await userDirectory.resolve(
      Object.values(doc.mcpServers).map(server => server.owner_id),
    )
    return {
      ...doc,
      mcpServers: Object.fromEntries(Object.entries(doc.mcpServers).map(([code, server]) => [
        code,
        server.owner_id
          ? {
            ...server,
            ownerIdentity: identities.get(server.owner_id)
              || { id: server.owner_id, displayName: '未知用户', avatarUrl: '' },
          }
          : server,
      ])),
    }
  }
  if (req.method === 'GET') sendJson(res, 200, await withOwners(await mcp.get()))
  else if (req.method === 'PUT') {
    const body = await readJsonBody(req, config.limits.bodyLimitBytes)
    try {
      const saved = await mcp.put({ username, version: body.version, mcpServers: body.mcpServers })
      sendJson(res, 200, await withOwners(saved))
    }
    catch (error) {
      if (error instanceof McpVersionConflictError) throw Errors.conflict(error.message, { version: error.currentVersion })
      throw Errors.badRequest(error.message)
    }
  } else throw Errors.notFound('没有这个接口')
  return true
}
