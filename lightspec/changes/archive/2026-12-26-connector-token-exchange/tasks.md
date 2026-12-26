## 1. 令牌留存与交换
- [x] 1.1 `src/identity/oidc.js` 的 `handleCallback` 返回令牌包（accessToken/refreshToken/expiresAt），并导出对接 `openid-client` 的 refresh/token-exchange 调用。
- [x] 1.2 新增 `src/mcp/token-exchange.js`：按用户读取 OIDC 令牌、refresh 续期、RFC 8693 交换、内存缓存与 `invalidate`。
- [x] 1.3 `src/http/server.js` OIDC 回调成功后加密保存用户令牌；保存失败不阻断登录。
- [x] 1.4 `src/config.js` 与 `src/settings/store.js` 增加 `mcp.token_exchange.enabled/audience/scope` 与校验，`.env.example` 补样例。

## 2. 运行时注入
- [x] 2.1 `src/agent/mcp.js` 的 fetch 包装在无静态凭据时注入交换令牌，401 失效重试一次；交换不可用/失败保持现有 MCP OAuth 行为。
- [x] 2.2 `src/index.js` 创建并挂载令牌 broker，`run-service.js` / `run-turn.js` 透传到 `buildMcpExtensions`。

## 3. 验证
- [x] 3.1 新增 `test/mcp-token-exchange.test.js`：交换请求参数、缓存、过期 refresh、失效重换、无令牌回落。
- [x] 3.2 扩展 `test/oidc-provider.test.js`（回调返回令牌）与 `test/mcp-runtime.test.js`（注入/不覆盖静态凭据/交换失败回落）。
- [x] 3.3 运行相关 `node --test`、`npm run lint` 与 `lightspec validate connector-token-exchange --strict`。
