## ADDED Requirements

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
