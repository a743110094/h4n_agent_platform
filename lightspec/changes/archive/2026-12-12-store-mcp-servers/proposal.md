# MCP 服务改为独立关系表

## Why
管理员目录目前把所有端点放在同一条通用 KV 记录中，服务不是独立实体。需要让每台服务都有明确的数据库行、主键和字段，并迁移已有配置而不破坏 Agent 绑定。

## What Changes
新增 `mcp_servers`，每台一行；新增仅含单例 ID 和 version 的 `mcp_catalog_revision`，保持现有目录接口的乐观锁（包括空目录）。不在 ap_kv 里读写 MCP 目录。

## Impact
Prisma schema、PostgreSQL 迁移、MCP store、存储测试和文档。UI、HTTP 格式、权限和 Agent 快照不变。
