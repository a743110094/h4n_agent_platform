# 025 会话最新运行查询的索引风险

**严重性：** 低（风险）  
**类型：** 数据库性能 / 观测接口  
**状态：** 已记录，待运行数据评估

## 问题

`latestRun` 查询按 `username + sessionKey` 过滤，并按 `startedAt/runId` 倒序。现有索引是 `[username, startedAt]`，没有包含 `sessionKey` 的复合索引；超大账号可能增加扫描量。

## 当前处理

- 查询正确限制在当前用户名和会话，返回 `null` 或单条最新运行。
- 与分页查询位于同一个 `RepeatableRead` 事务。
- 本轮不贸然新增迁移，避免只为潜在风险改变生产表结构。

## 后续验证

结合真实数据量执行 `EXPLAIN ANALYZE`；若确认热点，再新增 `[username, sessionKey, startedAt]` 复合索引及迁移。
