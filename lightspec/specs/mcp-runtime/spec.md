# mcp-runtime Specification

## Purpose
TBD - created by archiving change add-mcp-servers. Update Purpose after archive.
## Requirements
### Requirement: MCP Tools Reach The Model

一轮对话 SHALL 把该 Agent 版本已绑定且管理员启用的 MCP 服务器的工具接进 pi 的会话，工具名沿用 pi 的
`mcp__<server>__<tool>` 约定，与沙盒版 `bash`/`read`/`write`/`edit` 以及 AP 工具并存。

#### Scenario: direct 暴露直接出现在工具声明里
- **WHEN** 用户配置了一台 `exposure: "direct"` 的服务器并开始新一轮
- **THEN** 该服务器的工具在本轮即可被模型直接调用，无需先搜索

#### Scenario: codemode / deferred 暴露按配置生效
- **WHEN** 服务器 `exposure` 为 `codemode` 或 `deferred`
- **THEN** 对应的 `codemode` / `tool_search` 工具在本轮被激活，MCP 工具经它们可达
- **AND** 这些工具没有被声明进模型的工具列表（除 `direct` 的部分）

#### Scenario: hidden 的工具不可达
- **WHEN** 服务器 `exposure: "hidden"` 或 `enabled: false`
- **THEN** 本轮没有任何该服务器的工具可被调用

### Requirement: MCP Wiring Preserves Multi-Tenant Isolation

接入 MCP SHALL NOT 削弱既有隔离契约：宿主机上的扩展与技能仍然不被加载，MCP 连接
只来自该 Agent 显式绑定且启用的目录条目，不带任何进程级共享状态。

#### Scenario: 磁盘扩展仍然不加载
- **WHEN** 本轮加载了 MCP 扩展
- **THEN** `noExtensions`/`noSkills` 语义不变，宿主机 `~/.pi` 下的扩展与技能都不进入会话

#### Scenario: 只连本用户配置的服务器
- **WHEN** 用户 A 与用户 B 同进程并发各跑一轮
- **THEN** 各自只连其 Agent 版本已绑定的服务器，不共享连接或会话状态

#### Scenario: 运行期产物随本轮销毁
- **WHEN** 一轮结束（正常或异常）
- **THEN** MCP 连接被关闭，`agentDir` 下的 MCP 日志/凭据文件随临时目录一起删除

### Requirement: No Local Process Spawning For MCP

运行时 MUST NOT 为用户配置启动本地进程；stdio 传输在本项目内不可达，即使绕过
HTTP 校验写入库也不得被执行。

#### Scenario: 库里残留的 stdio 条目被跳过
- **WHEN** 存储中出现带 `command` 的历史条目（例如手工改库）
- **THEN** 该条目被跳过并在本轮日志中记一条 warn，同轮其它服务器照常工作

### Requirement: MCP Failures Are Contained

单台服务器连接失败 SHALL NOT 让整轮失败或阻塞用户；错误记入本轮日志，其余工具与
服务器继续可用，首个 prompt 的等待时长受上限约束。

#### Scenario: 一台挂了不影响其它
- **WHEN** 配置了两台服务器，其中一台域名解析失败
- **THEN** 本轮正常完成，日志里有该服务器的错误，另一台的工具可正常调用

#### Scenario: 连接等待有上限
- **WHEN** 某服务器连接长时间无响应
- **THEN** 首轮 prompt 的连接等待不超过设定上限（默认 10s），随后照常开始回答

### Requirement: MCP Feature Gate

MCP 能力 SHALL 由配置开关控制；关闭时系统行为与本次变更前完全一致。

#### Scenario: 关闭时不加载扩展
- **WHEN** `MCP_ENABLED=0`
- **THEN** 本轮不加载 MCP 扩展，不读配置，目录和管理接口 返回 404

### Requirement: Server selected MCP only agents
平台 SHALL 对服务端指定的助手只提供已绑定且授权的直接 MCP 工具。
#### Scenario: 受限会话
- **WHEN** 会话绑定的助手属于仅 MCP 范围
- **THEN** 命令、文件、通用代码执行、插件和隐藏工具均不可用
- **AND** 没有可用目录时拒绝本次执行
#### Scenario: 普通助手
- **WHEN** 未指定该助手
- **THEN** 沿用原有能力策略

### Requirement: Correlate connector failures
平台 SHALL 在上游失败时只提取合法请求标识关联运行日志。
#### Scenario: HTTP 503
- **WHEN** 连接器返回带合法请求号的错误响应
- **THEN** 记录请求号和状态，不记录内容和认证头

### Requirement: 连接器令牌自动交换与注入
系统 SHALL 在开启令牌交换且用户存有 IdP 令牌时，为没有静态凭据的 MCP 连接器自动换取目标 audience 的短时令牌并作为 Bearer 注入请求；交换不可用时 MUST 保持现有 MCP OAuth 行为不变。

#### Scenario: 自动注入交换令牌
- **WHEN** 开启 `mcp.token_exchange`，用户已通过 OIDC 登录，连接器未配置静态 `Authorization` 或 `x-api-key`
- **THEN** 该连接器的每次请求携带用 RFC 8693 token exchange 换取的 `Authorization: Bearer` 令牌，用户无需点击授权

#### Scenario: 不覆盖静态凭据
- **WHEN** 连接器配置了静态 `Authorization` 或 `x-api-key` 头
- **THEN** 不进行令牌交换、不覆盖原有请求头

#### Scenario: 连接器级 opt-in
- **WHEN** `mcp.token_exchange.servers` 为空，或 allowlist 不含当前连接器且不是 `*`
- **THEN** 不注入交换令牌，行为与未开启令牌交换一致

#### Scenario: 交换不可用时回落
- **WHEN** 令牌交换关闭、用户没有可用 IdP 令牌或交换请求失败
- **THEN** 不注入令牌、不阻断本轮，沿用现有 MCP OAuth 流程

#### Scenario: 令牌失效自动重试
- **WHEN** 携带交换令牌的请求返回 401 且请求体可重放
- **THEN** 失效该用户的缓存令牌、重新换取后重试一次；仍失败则按原流程处理

#### Scenario: 过期前静默续期
- **WHEN** 用户 access_token 临近过期且存有 refresh_token
- **THEN** 先用 refresh_token 续期再执行交换，用户无感

#### Scenario: 令牌不落日志
- **WHEN** 连接器请求失败或交换失败记录日志
- **THEN** 日志只记录状态与原因，不包含任何令牌内容

