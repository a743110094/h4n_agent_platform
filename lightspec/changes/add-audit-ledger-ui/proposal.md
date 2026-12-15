# Change: 管理台审计页升级为可筛选台账

## Why
管理台「审计」页目前只是一张只读表（`GET /v1/admin/audit`，游标分页、`events` 数组），既不能按操作者/对象/动作/时间筛选，也看不到一次变更的前后值。后端已对齐两个页码分页端点（管理操作、任务运行），前端需要按该契约把这一页升级为可筛选、可看详情的台账。

## What Changes
- 审计页拆成「管理操作」「任务运行」「系统配置」三个子页签，各自带筛选表单、表格、分页（上一页/下一页、第 x/y 页；系统配置因旧接口无 total 只给页数）。
- 管理操作：按操作者、对象类型、对象关键字、操作类型、起止时间筛选；列表显示时间/操作者/对象（名称 + 类型标签）/操作类型/结果；行内详情逐字段对照 `before` / `after`。
- 任务运行：按任务 ID、任务类型、状态、操作者、起止时间筛选；列表显示开始时间/任务/状态/触发者/耗时/失败原因（截断 + title）；详情显示 taskId、runId、errorCode、traceId、失败原因全文、起止与耗时。
- 新增前端纯函数模块 `web/src/lib/audit.js`（筛选参数拼装、前后值 diff、耗时格式化），用 `node:test` 覆盖。
- 新增第三个子页签「系统配置」：PR #22 引入的 `admin.settings.write/reset/clear/refresh/test_email` 只落在 `ap_audit_event`（管理接口调用维度），台账写入点没有覆盖配置项，因此这一种模式读取旧的 `GET /v1/admin/audit`，用 `actor`/`action`/`from`/`to` 筛选，按 `limit = page × pageSize + 1` 取前缀在前端切片翻页。
- 删除旧的 `adminAuditEvents` / `adminAuditLoading` / `adminAuditFilters` 状态与 `adminAudit` 的全局形状（改成按模式分槽）；`adminListAudit` 作为「系统配置」模式的方法保留（旧接口没有退役 —— 它仍是配置变更的唯一来源）。

## 接口契约（与后端对齐，不改字段）
统一前缀 `/v1`，JSON camelCase，时间 ISO8601 UTC，`page` 从 1 起，`pageSize` 默认 20、最大 100，响应 `{ items, total, page, pageSize }`。

- `GET /v1/admin/audit/operations`：`operator`、`objectType`(account|account_role|account_status|account_group|group_quota)、`object`、`action`(role_change|disable|enable|group_change|quota_change)、`startTime`、`endTime`、`page`、`pageSize`；列表项 `{ id, operatorId, operatorName, objectType, objectId, objectName, action, result, createdAt }`。
- `GET /v1/admin/audit/operations/{id}`：列表字段 + `{ before, after }`（扁平对象，不适用时 `null`）。
- `GET /v1/admin/audit/task-runs`：`taskId`、`taskType`(scheduled|cloud)、`status`(success|failed)、`operator`、`startTime`、`endTime`、`page`、`pageSize`；列表项 `{ id, taskId, taskName, taskType, runId, status, reason, startedAt, finishedAt, durationMs, triggeredBy, operatorName }`。
- `GET /v1/admin/audit/task-runs/{id}`：列表字段 + `{ errorCode, traceId }`。
- `GET /v1/admin/audit`（旧，游标分页，供「系统配置」模式）：`actor`、`action`、`from`、`to`、`limit`；响应 `{ events }`，**无 `total` / `page`**。

## Impact
- 影响能力：新增 `admin-audit` 能力（管理台审计台账）。
- 影响代码：`web/src/lib/api.js`、`web/src/lib/audit.js`（新）、`web/src/stores/state.js`、`web/src/stores/admin.js`、`web/src/stores/app.js`（登出清空）、`web/src/pages/AdminPage.vue`、`web/test/audit.test.js`（新）。
- 不改后端、数据库、Prisma 或部署配置；不新增 npm 依赖。
