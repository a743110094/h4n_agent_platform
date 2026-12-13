# agent-mcp-binding Specification

## Purpose
TBD - created by archiving change bind-agent-mcp. Update Purpose after archive.
## Requirements
### Requirement: 管理员目录
系统 SHALL 只允许管理员维护 MCP 条目及凭据。

#### Scenario: 普通用户浏览目录
- **WHEN** 用户为 Agent 选择服务
- **THEN** 只返回已启用条目的 ID、名称和说明，不返回 URL 或 headers；普通用户不能写目录

### Requirement: 显式绑定后连接
系统 SHALL 只连接服务端解析的当前 Agent 版本显式绑定且仍启用的服务。

#### Scenario: 两个 Agent
- **WHEN** A 绑定天气服务而 B 未绑定
- **THEN** 仅 A 能发现并调用天气工具；B 与通用聊天均不向天气服务发送请求

#### Scenario: 服务停用或删除
- **WHEN** 后台停用或删除已绑定服务
- **THEN** 下一轮不连接该服务，不回退到其他目录项

