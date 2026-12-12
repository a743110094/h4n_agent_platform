import { Errors } from '../../errors.js'
import { McpVersionConflictError } from '../../mcp/store.js'

export function createMcpRoutes({ mcp, config }) {
  return async ({ req, res, url, subject, sendJson, readJsonBody }) => {
    if (url.pathname !== '/v1/mcp') return false
    if (!mcp?.enabled) throw Errors.notFound('本部署未启用 MCP')
    const username = subject.username
    if (req.method === 'GET') {
      sendJson(res, 200, await mcp.get({ username }))
      return true
    }
    if (req.method !== 'PUT') throw Errors.notFound('没有这个接口')
    const body = await readJsonBody(req, config.limits.bodyLimitBytes)
    if (!Number.isSafeInteger(body?.version) || body.version < 0 || !body.mcpServers || typeof body.mcpServers !== 'object' || Array.isArray(body.mcpServers)) {
      throw Errors.badRequest('需要非负整数 version 和对象 mcpServers')
    }
    try {
      sendJson(res, 200, await mcp.put({ username, version: body.version, mcpServers: body.mcpServers }))
    } catch (error) {
      if (error instanceof McpVersionConflictError) throw Errors.conflict(error.message, { version: error.currentVersion })
      throw Errors.badRequest(error.message)
    }
    return true
  }
}
