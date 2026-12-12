## 1. 配置面（可不依赖运行时）

- [x] 1.1 `src/mcp/validate.js`：`assertPublicHttpsUrl()`、条目字段白名单、名称字符约束、
      拒 `command`/`args`/`type:sse`、条数上限；纯函数，配 `test/mcp-validate.test.js`
- [x] 1.2 `src/mcp/store.js`：`get({username})` / `put({username, version, servers})`，
      走 `storage.mapFor('mcp_servers', username)`；写入前用 1.1 校验，版本 CAS 冲突抛
      `VersionConflictError`；`headers` 读时掩码、写时 `***` 保留原值；单测覆盖
      增改删、并发 409、掩码保留、用户隔离
- [x] 1.3 `src/config.js`：`MCP_ENABLED`（默认跟随部署）、`MCP_MAX_SERVERS`（默认 10）、
      `MCP_STARTUP_WAIT_MS`；`.env.example` 同步；补 `test/env-example.test.js` 需要的行
- [x] 1.4 `src/http/routes/mcp.js`：`GET /v1/mcp`（`{version, mcpServers}`）、
      `PUT /v1/mcp`（带 version，409/400 分支）；`src/http/server.js` 挂载；
      `MCP_ENABLED=0` 时 404。API 测试：`test/mcp-api.test.js`

## 2. 运行时接线

- [x] 2.1 `src/agent/mcp.js`：`buildMcpExtension({ servers, agentDir })` → `createMcpExtension({ loadConfig, logPath })`；
      过滤 stdio 残留条目并 warn；空清单返回 null（不挂扩展）
- [x] 2.2 `src/agent/run-turn.js`：`extensionFactories` 挂 MCP（+ 需要时 codemode / tool_search）；
      保留 `noExtensions: true, noSkills: true`；`createAgentSession` 之后
      `await session.bindExtensions({})`；MCP 扩展加载失败要让本轮继续而不是抛
- [x] 2.3 配置读取放进 run 开始时（`run-service.js` 已有 async 装配点），并把结果传进 `runTurn`；
      不要在 `runTurn` 里直接读库
- [x] 2.4 `test/mcp-runtime.test.js`：假服务器（本地 http server 桩）验证 direct 工具挂上、
      挂掉的服务器不影响本轮、`MCP_ENABLED=0` 时不加载、stdio 条目被跳过

## 3. 界面

- [x] 3.1 `web/src/modules/settings`（或 admin 内新增组件）：服务器列表 + 表单
      （name / url / headers / description / enabled / exposure / timeout），保存走整份 PUT
- [x] 3.2 处理 409：提示"已被别处修改，已刷新为最新"并重新 GET
- [x] 3.3 headers 输入展示 `***` 占位，未改动则原样提交以保留密钥

## 4. 收尾验证

- [x] 4.1 容器内冒烟：`codemode` 的 QuickJS WASM 在镜像里可用（跑一条 codemode 脚本）
- [x] 4.2 `npm run check`（isolation + lint + test）全绿
- [x] 4.3 文档：`docs/ARCHITECTURE.md` 能力表补一行 MCP；`README` 的配置项表补 `MCP_*`
- [x] 4.4 LightSpec 严格校验并归档，已提 [PR #1](https://github.com/a743110094/h4n_agent_platform/pull/1) 到 `develop`
