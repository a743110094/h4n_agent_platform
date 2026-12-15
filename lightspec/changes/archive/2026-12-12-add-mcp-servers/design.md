## Context

pi `@earendil-works/pi-coding-agent` 0.99.1 已内置 MCP 支持，SDK 侧只差接线：

- `createMcpExtension({ loadConfig })`：扩展工厂，`session_start` 时连接服务器
- `session.bindExtensions({})`：触发 `session_start` —— `src/agent/run-turn.js` 目前**没调用**
- `createCodemodeExtension()` / `createToolSearchExtension()`：`codemode` / `deferred` 暴露面需要
- `DefaultResourceLoader` 的 `noExtensions: true` 只挡**磁盘**扩展
  （`dist/core/resource-loader.js:403`），inline 工厂照载 —— 所以挂 MCP 不破隔离契约

约束来自项目本身：多租户（宿主机零共享状态）、无状态单轮（`finally` 删临时目录）、
工具执行下沉沙盒、工具集 run 级构建（`src/agent/tools.js`）。

## Goals / Non-Goals

- Goals
  - 用户能配置远程 MCP 服务器并在对话里用上它的工具
  - 配置格式标准，可与其它 MCP 客户端互通
  - 不削弱任何现有隔离与安全契约
- Non-Goals
  - stdio 传输（一期完全不做）
  - OAuth 登录（每 run 临时 `agentDir` 保不住 `mcp-auth.json`，服务器侧也无浏览器回调）
  - 连接测试 / 工具预览 UI
  - 跨用户共享服务器、管理员下发的组织级服务器

## Decisions

### D1：配置存 `ap_kv`，不落地 `mcp.json`

`storage.mapFor('mcp_servers', username).put('config', { version, mcpServers })`，
一次读、一次写。`createMcpExtension` 的 `loadConfig` 直接回这份数据，不经过文件。

- 备选：每 run 往临时 `agentDir` 写一份 `mcp.json` 让扩展按默认逻辑读。
  拒绝原因：多一次磁盘写、多一份需要清理的明文密钥、还得处理 project trust。
- 备选：新建 Prisma 表。拒绝原因：一份 JSON 文档不值得一张表，`ap_kv` 已在用
  （projects / crons / agents 同款）。

### D2：整份 PUT + `version` 乐观锁，不做 per-server REST

UI 是 per-server 表单，但接口只给 `GET /v1/mcp` 与 `PUT /v1/mcp`：

- 表单本地编辑整份清单，保存时一次 PUT
- 复用 `src/agents/store.js` 的乐观锁思路（`map.update` 事务内比较版本），409 回当前版本

- 备选：`POST/PATCH/DELETE /v1/mcp/servers/:name`。拒绝原因：四条路由 + 四套校验，
  换来的只是"少传几百字节"。

### D3：一期默认 `exposure: "direct"`，但三种间接暴露面都支持

`direct` 行为最可预测：工具直接进声明，不依赖 `codemode`/`tool_search` 是否被激活。
`noTools: 'builtin'` 只清初始激活列表（`dist/core/sdk.js:148`），不影响扩展注册的工具；
`codemode`/`deferred` 由 MCP 扩展自己 `pi.setActiveTools()` 激活
（`dist/extensions/mcp/index.js:276-283`），因此三种模式都能work。
默认 `direct` 的原因是它最少概念、最少活动部件。

- 已知天花板：服务器多了会撑工具声明。届时把默认改 `deferred`，配置字段已经留着。
- 需要验证：`codemode` 跑在 QuickJS WASM worker 里，依赖
  `quickjs-wasi/quickjs.wasm`（在 `node_modules` 内，Dockerfile 整包 COPY → 应当可用），
  但必须在容器里实测一次。

### D4：拒 stdio（无开关）

stdio = 平台 pod 内 `npx`/`uvx` 起任意进程，能读宿主文件系统、能连内网，
等于把 `SANDBOX_MODE=local` 的禁令绕过去。与 `CRON_CREDENTIAL_MODE` 不同，
这一条连"部署级开关"都不给：没有正当使用场景，给了就一定会被打开。

运行时二次防御：`loadConfig` 里过滤掉任何带 `command` 的条目（防手工改库/历史数据）。

### D5：URL 校验在一处，https + 拒内网字面量

`src/mcp/validate.js` 里 `assertPublicHttpsUrl()`：协议 https、主机不是
`localhost`/`*.localhost`/回环文字/`192.168.*`/`10.*`/`172.16-31.*`/`169.254.*`/`0.0.0.0`/`[::1]`。

- 天花板：只挡字面量，不解析 DNS，因此"A 记录指向 169.254"挡不住。
  真正的修法是把 `createTransport` 换成"解析 → 校验 → pin IP 连接"，
  那需要自定义传输实现，超出本期。
- 现状参考：仓库目前没有 SSRF 防护（bash 走沙盒，只有 web 工具出网），
  而 MCP 的 `url` 是用户直接给的、由平台进程 fetch —— 所以这条必须在本期落地。

### D6：密钥明文入库 + 读时掩码 + `***` 保留语义

与 `CRON_CREDENTIAL_MODE=stored` 同一风险级别（拿到库 = 拿到这些 token）。
实现上：

- GET 与 UI 只回 `headers` 的键名，值统一回 `***`
- PUT 时值严格等于 `***` 表示"保留库里原值"，store 在事务内与本条现有值合并
- 不做静态加密：没有现成的密钥管理，临时造一个（env 里塞主密钥）只会变成下一个
  "看起来加密了"的问题。要真加密就先做凭据代持，那是另一件事。

### D7：插件工具钩子暂不覆盖 MCP 工具

`before_tool_call`/`after_tool_call`（`src/tools/plugin-api.js`）是包在 `customTools`
上的薄封装，而 MCP 工具由扩展注册，不走这条管道。本期接受这个缺口并写清；
若要统一闸门，后续改成 pi 扩展形式的 `tool_call` handler。

### D8：失败隔离与生命周期

- 一台服务器失败只记日志（`runLogger.warn`），不影响其它服务器与整轮
- `startupWaitMs` 沿用默认 10s，不额外加大
- `agentDir` 是每 run 临时目录 → `mcp.log`、`mcp-auth.json` 随 run 销毁；
  session 结束（`finally`）时 `session.dispose()` 已关闭连接

## Risks / Trade-offs

- 工具声明膨胀（`direct` + 多台服务器）→ 默认 `direct`，天花板已记录，配置项留好
- 明文密钥在库里 → 与 cron 凭据同级，读接口掩码；文档明确写出风险
- DNS rebinding 绕过 URL 校验 → 记录为已知缺口，升级路径是自定义 transport
- `codemode` 的 WASM 依赖在容器里不可用 → 加一项容器内冒烟验证任务
- pi 版本升级后扩展 API 变动（`createMcpExtension` 签名）→ 测试里直接覆盖接线，
  升级时失败会立刻暴露

## Migration Plan

- 无 schema 变更，无数据迁移
- `MCP_ENABLED=0`（或未配置任何服务器）时行为与本变更前一致
- 回滚：删除配置即回到原状；代码回滚不涉及数据

## Open Questions

- 组织级/管理员下发的 MCP 服务器（共享）要不要做 → 本期不做，共享需先有权限层
- 是否需要"连接测试"按钮 → 本期不做（真正需要时会先有 `/mcp` 式的诊断接口）
