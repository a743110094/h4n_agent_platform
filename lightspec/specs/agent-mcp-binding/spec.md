# agent-mcp-binding Specification

## Purpose
TBD - created by archiving change bind-agent-mcp. Update Purpose after archive.
## Requirements
### Requirement: 管理员目录
系统 SHALL 只允许管理员创建 MCP 条目及维护凭据；个人 Agent 的使用权限不因管理员身份自动提升。

#### Scenario: 普通用户浏览目录
- **WHEN** 用户为 Agent 选择服务
- **THEN** 只返回该账号可用的已启用项的 ID、名称、Code、说明、可见性，不返回 URL、owner_id 或 headers。

### Requirement: 显式绑定后连接
系统 SHALL 只连接服务端解析的当前 Agent 版本显式绑定且仍启用的服务。

#### Scenario: 两个 Agent
- **WHEN** A 绑定天气服务而 B 未绑定
- **THEN** 仅 A 能发现并调用天气工具；B 与通用聊天均不向天气服务发送请求

#### Scenario: 服务停用或删除
- **WHEN** 后台停用或删除已绑定服务
- **THEN** 下一轮不连接该服务，不回退到其他目录项

### Requirement: Enforce visibility at discovery, binding and execution
系统 SHALL 只允许已认证账号选择和使用已启用的公共服务及自己的私有服务。

#### Scenario: 公共改为私有
- **WHEN** 已绑定服务改为其他账号私有
- **THEN** 下一轮不连接且无法发现其工具；该账号无法通过提交服务 ID 新建绑定。

