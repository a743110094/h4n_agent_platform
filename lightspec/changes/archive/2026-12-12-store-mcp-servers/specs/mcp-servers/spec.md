## ADDED Requirements
### Requirement: Independent server rows
系统 SHALL 在独立 PostgreSQL 表 `mcp_servers` 保存管理员目录，每个服务一行，以稳定 ID 为主键，不在通用 KV 里读写服务配置。

#### Scenario: 迁移已有服务
- **WHEN** 对含已绑定服务的目录执行迁移
- **THEN** 对应行保留原 ID、名称、配置及认证头；原快照绑定无需修改，旧个人配置不会导入。

#### Scenario: 目录冲突及空目录
- **WHEN** 两个管理员基于相同版本写入，或删除全部服务器
- **THEN** 并发写入仅一个成功；冲突不产生部分变更；即使目录为空仍保留最新版本。
