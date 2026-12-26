# Change: 连接器令牌自动交换（Keycloak RFC 8693）

## Why
内嵌页没有连接器授权入口，OAuth 型 MCP 连接器需要用户另开标签页到 `/connectors` 逐人点击授权，
否则工具不可用、报连接失败。OIDC 登录已经证明用户身份，却没有把这份身份用于连接器：
登录回调拿到 IdP 令牌后只取了 claims，把令牌丢掉了。

## What Changes
- OIDC 登录回调把用户令牌（access/refresh）加密留存，按用户隔离，供服务端换取连接器令牌；令牌不下发浏览器、不写日志。
- 新增连接器令牌交换模块：用 RFC 8693 token exchange 向 Keycloak 换取目标 audience 的短时令牌，
  复用 refresh_token 静默续期，按用户内存缓存，可失效重换。
- MCP 运行时对没有静态凭据（`Authorization`/`x-api-key`）的连接器自动注入交换得到的 Bearer 令牌；
  收到 401 时失效缓存重试一次；交换关闭、无用户令牌或交换失败时回落到现有 MCP OAuth 手动流程，不阻断对话。
- 系统配置新增 `mcp.token_exchange.enabled` / `mcp.token_exchange.audience` / `mcp.token_exchange.scope`
  （环境变量与后台系统设置均可配）。

## Non-Goals
- 不改现有 MCP OAuth 回调、`/connectors` 授权页与用户逐连接器手动授权流程（保留为兜底）。
- 不在平台内实现 Keycloak 配置（token-exchange 开关、audience client、策略由部署侧一次性配置）。
- 不向浏览器或前端日志暴露任何 IdP/连接器令牌。
- 不改沙盒、会话存储、Agent 绑定或 MCP 工具暴露方式。

## Impact
- Affected specs: `auth-oidc`、`mcp-runtime`
- Affected code: `src/identity/oidc.js`、`src/mcp/token-exchange.js`（新增）、`src/http/server.js`、
  `src/agent/mcp.js`、`src/agent/run-turn.js`、`src/agent/run-service.js`、`src/index.js`、
  `src/config.js`、`src/settings/store.js`、`.env.example`、相关测试
