import { Errors } from '../../errors.js'
import { McpVersionConflictError } from '../../mcp/store.js'

export function createMcpRoutes({ mcp }) {
  return async ({ req, res, url, subject, sendJson }) => {
    if (url.pathname !== '/v1/mcp/catalog' || req.method !== 'GET') return false
    if (!mcp?.enabled) throw Errors.notFound('本部署未启用 MCP')
    sendJson(res, 200, { servers: await mcp.listAvailable({ username: subject.username }) })
    return true
  }
}

// Dispatched by accountRoutes only after the database-backed admin role check.
export async function handleAdminMcp({ req, res, username, mcp, config, sendJson, readJsonBody }) {
  if (!mcp?.enabled) throw Errors.notFound('本部署未启用 MCP')
  if (req.method === 'GET') sendJson(res, 200, await mcp.get())
  else if (req.method === 'PUT') {
    const body = await readJsonBody(req, config.limits.bodyLimitBytes)
    try { sendJson(res, 200, await mcp.put({ username, version: body.version, mcpServers: body.mcpServers })) }
    catch (error) {
      if (error instanceof McpVersionConflictError) throw Errors.conflict(error.message, { version: error.currentVersion })
      throw Errors.badRequest(error.message)
    }
  } else throw Errors.notFound('没有这个接口')
  return true
}
