# Change: 支持 MCP（Model Context Protocol）远程服务器

## Why

用户希望把外部 MCP 生态的工具接进对话（Sentry、内部知识库、自建 MCP 服务等）。
pi 引擎 0.99.1 已内置 MCP 实现（`createMcpExtension`），本项目的缺口只剩三件：
配置存哪儿、怎么在多租户下安全地传进去、以及 `run-turn.js` 现在既没挂扩展也没
`bindExtensions()`。自己实现协议是重复劳动，不必要。

## What Changes

- 新增 per-user 的 MCP 服务器配置存储，格式沿用 MCP 生态通用的
  `{"mcpServers": {...}}`（Claude Desktop / Cursor / VS Code 可直接复制粘贴）。
- 新增 `GET/PUT /v1/mcp` 一对接口：整份配置读写，写入带 `version` 乐观锁（与
  `src/agents/store.js` 同一模式），读取时 `headers` 值脱敏。
- 管理台新增「MCP 服务器」面板：per-server 表单增删改（name / url / headers /
  description / enabled / exposure / timeout），保存走整份 PUT。
- `src/agent/run-turn.js` 挂上 `createMcpExtension`（inline extension factory），
  并在建好 session 后 `await session.bindExtensions({})`；按配置需要一并挂
  `createCodemodeExtension` / `createToolSearchExtension`。
- **BREAKING（面向能力范围，不是接口）**：一期**不支持 stdio**（`command`/`args`）。
  stdio 会在平台 pod 里起任意进程、绕过沙盒，和多租户隔离契约 #2 直接冲突。

## Impact

- Affected specs: `mcp-servers`（配置面）、`mcp-runtime`（运行时接线）
- Affected code:
  - 新增 `src/mcp/store.js`、`src/mcp/validate.js`、`src/agent/mcp.js`、
    `src/http/routes/mcp.js`
  - 修改 `src/agent/run-turn.js`（resourceLoader + bindExtensions）
  - 修改 `src/http/server.js`（路由挂载）、`src/index.js`（store 注入）、
    `src/config.js`（`MCP_ENABLED`、条数上限）
  - 修改 `web/src/pages/AdminPage.vue`（或同级面板组件）
- 不新增数据库表：复用 `ap_kv`（`collection=mcp_servers`, `owner=<username>`）
- 无迁移、无破坏性接口变更；`MCP_ENABLED=0` 时行为与今天完全一致
