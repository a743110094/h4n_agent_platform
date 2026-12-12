# mcp-servers Specification

## Purpose
TBD - created by archiving change add-mcp-servers. Update Purpose after archive.
## Requirements
### Requirement: Per-User MCP Server Configuration

系统 SHALL 按 `username` 强隔离地保存用户的 MCP 服务器清单，格式为 MCP 生态通用的
`{"mcpServers": {"<name>": {...}}}`，使其它 MCP 客户端（Claude Desktop / Cursor / VS Code）
的配置可以原样导入导出。

#### Scenario: 保存并读回配置
- **WHEN** 用户 PUT 一份合法配置（`mcpServers.docs = { url: "https://example.com/mcp" }`）
- **THEN** 随后 GET 返回同一份服务器清单，`url` 与 `description` 原样一致

#### Scenario: 不同用户互不可见
- **WHEN** 用户 A 保存了服务器 `docs`，用户 B 请求自己的配置
- **THEN** 用户 B 的清单里没有 `docs`

#### Scenario: 未配置时为空清单
- **WHEN** 新用户第一次 GET `/v1/mcp`
- **THEN** 返回 `{ version: 0, mcpServers: {} }`，不报错

### Requirement: MCP Server Entry Validation

系统 SHALL 在写入前校验每个服务器条目，拒绝任何不满足约束的配置，并把失败原因
以 400 返回给调用方；校验失败的写入 MUST NOT 改变已保存的配置。

#### Scenario: 只允许 streamable HTTP 传输
- **WHEN** 条目带 `command` 或 `args`（stdio）
- **THEN** 返回 400，说明一期不支持 stdio
- **WHEN** 条目带 `type: "sse"` 或 `"sse"`
- **THEN** 返回 400，说明只支持 streamable HTTP

#### Scenario: URL 必须为 https 且不能指向内网
- **WHEN** 条目 `url` 为 `http://`、或主机为 `localhost`/回环/IPv4 私网/`169.254.*`
- **THEN** 返回 400 并指出是 URL 校验失败

#### Scenario: 部署端点与认证头白名单
- **WHEN** URL 不在管理员批准的完整 HTTPS 端点中，或认证头不属于 Authorization / X-API-Key 字面量
- **THEN** 保存返回 400；空端点清单不放行任何服务器

#### Scenario: 名称与字段白名单
- **WHEN** 条目名含字母数字下划线连字符以外的字符，或含未知字段
- **THEN** 返回 400，指出具体条目名与字段

#### Scenario: 数量与体积上限
- **WHEN** 服务器条数超过 `MCP_MAX_SERVERS`（默认 10）或单个 `headers` 值超过上限
- **THEN** 返回 400

#### Scenario: 合法条目通过
- **WHEN** 提交 `{ url: "https://example.com/mcp", headers: { Authorization: "Bearer x" }, exposure: "direct", timeout: 30 }`
- **THEN** 写入成功并返回 200，`version` 加一

### Requirement: MCP Configuration Read Masks Secrets

`headers` 与凭据类字段 SHALL 在读取时脱敏：GET `/v1/mcp` 与 UI 只展示键名和掩码值，
不回传明文；明文仅在运行时装配时从存储层取出。

#### Scenario: 读接口不回传明文
- **WHEN** 用户保存了 `headers: { Authorization: "Bearer sk-123" }` 并 GET
- **THEN** 返回的 `Authorization` 值为掩码（如 `Bearer ***`），不含 `sk-123`

#### Scenario: 未修改的掩码值不被写回
- **WHEN** 客户端把 GET 得到的脱敏值原样 PUT 回来
- **THEN** 存储中的真实密钥保持不变，不会被掩码值覆盖

### Requirement: MCP Configuration Write Conflict Detection

配置写入 SHALL 携带客户端读到的 `version`；版本不一致时返回 409 并回当前版本号，
避免两个标签页同时编辑时静默覆盖。

#### Scenario: 陈旧版本被拒
- **WHEN** 客户端以 `version: 1` 写入，而存储中已是 `version: 2`
- **THEN** 返回 409，响应体带 `version: 2`
- **WHEN** 写入不带 `version`
- **THEN** 返回 400

### Requirement: MCP Configuration Panel

管理台 SHALL 提供 MCP 服务器面板，支持按服务器条目增、改、删（名称 / URL / Headers /
描述 / 启用 / 暴露方式 / 超时），保存后立即生效于**后续**的新一轮对话。

#### Scenario: 增删改走同一份配置
- **WHEN** 用户在面板里新增一台服务器并保存
- **THEN** 面板显示该条目，且 GET `/v1/mcp` 返回的清单包含它

#### Scenario: 停用不删除
- **WHEN** 用户把某服务器 `enabled` 置为 false
- **THEN** 条目仍在清单里，运行时不连接它

#### Scenario: 已在进行中的一轮不受影响
- **WHEN** 用户在某一轮对话进行中修改配置
- **THEN** 该轮使用的仍是它开始时读到的配置，下一轮才用新配置
