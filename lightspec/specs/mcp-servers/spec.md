# mcp-servers Specification

## Purpose
TBD - created by archiving change add-mcp-servers. Update Purpose after archive.
## Requirements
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

`headers` 与凭据类字段 SHALL 在读取时脱敏：GET `/v1/admin/mcp` 与 UI 只展示键名和掩码值，
不回传明文；明文仅在运行时装配时从存储层取出。

#### Scenario: 读接口不回传明文
- **WHEN** 管理员保存了 `headers: { Authorization: "Bearer sk-123" }` 并 GET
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
- **WHEN** 管理员在面板里新增一台服务器并保存
- **THEN** 面板显示该条目，且 GET `/v1/admin/mcp` 返回的清单包含它

#### Scenario: 停用不删除
- **WHEN** 管理员把某服务器 `enabled` 置为 false
- **THEN** 条目仍在清单里，运行时不连接它

#### Scenario: 已在进行中的一轮不受影响
- **WHEN** 管理员在某一轮对话进行中修改配置
- **THEN** 该轮使用的仍是它开始时读到的配置，下一轮才用新配置

### Requirement: 管理台列表与编辑体验
MCP 界面 SHALL 使用与模型管理页一致的工具栏、列表和表单层级，不在列表展示密钥；该界面 SHALL 位于管理台「连接器」页签内。

#### Scenario: 浏览并编辑
- **WHEN** 管理员打开管理台「连接器」页签
- **THEN** 显示一处标题和服务器列表，只有新增或编辑时展开表单，取消不写入。

#### Scenario: 删除条目
- **WHEN** 管理员点击删除
- **THEN** 确认后才提交，取消不影响目录。

### Requirement: Independent server rows
系统 SHALL 在独立 PostgreSQL 表 `mcp_servers` 保存管理员目录，每个服务一行，以稳定 ID 为主键，不在通用 KV 里读写服务配置。

#### Scenario: 迁移已有服务
- **WHEN** 对含已绑定服务的目录执行迁移
- **THEN** 对应行保留原 ID、名称、配置及认证头；原快照绑定无需修改，旧个人配置不会导入。

#### Scenario: 目录冲突及空目录
- **WHEN** 两个管理员基于相同版本写入，或删除全部服务器
- **THEN** 并发写入仅一个成功；冲突不产生部分变更；即使目录为空仍保留最新版本。

### Requirement: Unique MCP code and owner
系统 SHALL 为每台 MCP 保存唯一 code、visibility 和 owner_id，私有条目必须有所有者。

#### Scenario: 新建或改名
- **WHEN** 管理员创建 MCP 或修改已有条目的显示名
- **THEN** 新建默认私有且归属当前账号，重复 code 被拒绝；修改显示名不改变工具命名空间或绑定 UUID。

#### Scenario: 历史目录
- **WHEN** 数据库升级
- **THEN** 原条目迁为公共，保留 UUID，不伪造创建者。

### Requirement: 前台连接器页只读
前台 `/connectors` SHALL 只呈现连接器目录的说明信息：标记、名称、code、说明、可见性，以及用户自己的 OAuth 授权入口。管理员专用的服务器维护、端点白名单与「管理连接器」入口 MUST NOT 出现在这一页。

#### Scenario: 普通用户打开连接器页
- **WHEN** 普通用户打开 `/connectors`
- **THEN** 页面显示可用连接器目录（标记、名称、code、说明、可见性），不显示服务器表单、端点白名单或管理入口


#### Scenario: 管理员打开连接器页
- **WHEN** 管理员打开 `/connectors`
- **THEN** 页面与普通用户一致，仍为只读目录；管理操作位于管理台「连接器」页签

#### Scenario: MCP 运行时关闭
- **WHEN** MCP 运行时关闭且用户打开 `/connectors`
- **THEN** 页面说明该部署未启用 MCP 运行时、无法发现连接器，且不出现任何管理控件

### Requirement: 管理台连接器页签
管理台 SHALL 提供独立页签「连接器」，地址 `/admin/connectors`，承载服务器目录维护与端点白名单维护。该页签只在管理员角色下可达；旧地址 `/admin/mcp` SHALL 解析到同一页签。

#### Scenario: 管理员进入管理台连接器页签
- **WHEN** 管理员打开 `/admin/connectors`
- **THEN** 页面显示 MCP 服务器列表与端点白名单，可增删改服务器、添加与撤销端点授权

#### Scenario: 非管理员访问
- **WHEN** 非管理员直接打开 `/admin/connectors`
- **THEN** 不进入管理台，回到普通页面；管理接口仍在服务端拒绝

#### Scenario: 旧链接不落空
- **WHEN** 访问旧地址 `/admin/mcp`
- **THEN** 解析为管理台「连接器」页签，而不是前台只读页

