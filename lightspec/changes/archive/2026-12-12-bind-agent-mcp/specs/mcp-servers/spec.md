## REMOVED Requirements
### Requirement: Per-User MCP Server Configuration
**Reason**: 管理员统一维护目录。
**Migration**: 不自动迁移个人凭据。

## MODIFIED Requirements
### Requirement: MCP Configuration Read Masks Secrets

`headers` 与凭据类字段 SHALL 在读取时脱敏：GET `/v1/admin/mcp` 与 UI 只展示键名和掩码值，
不回传明文；明文仅在运行时装配时从存储层取出。

#### Scenario: 读接口不回传明文
- **WHEN** 管理员保存了 `headers: { Authorization: "Bearer sk-123" }` 并 GET
- **THEN** 返回的 `Authorization` 值为掩码（如 `Bearer ***`），不含 `sk-123`

#### Scenario: 未修改的掩码值不被写回
- **WHEN** 客户端把 GET 得到的脱敏值原样 PUT 回来
- **THEN** 存储中的真实密钥保持不变，不会被掩码值覆盖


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
