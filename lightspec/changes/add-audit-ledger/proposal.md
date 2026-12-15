# Change: 管理操作与任务运行审计台账

## Why
管理员改角色 / 禁用 / 改分组 / 改额度之后没有任何地方能回答"谁在什么时候把谁的什么改成了什么"；
定时任务跑失败时只有一行 fireLog，跨任务、按时间查不了。

## What Changes
- 新增 `ap_admin_audit_operation`（操作台账，只追加），在 user-store / group-store 的变更成功处写入。
- `ap_cloud_task_run` 增四列（task_type / task_id / task_name / triggered_by），复用现有运行主表作为任务运行审计，不建第二套。
- 失败运行落脱敏后的可读原因（error_message），带截断上限。
- 新增两条管理查询接口：`/v1/admin/audit/operations`、`/v1/admin/audit/task-runs`（含详情），page/pageSize 分页。
- 保留既有 `/v1/admin/audit`（ap_audit_event，接口调用维度）不动。

## Impact
- 涉及规格：新增 capability `audit-ledger`
- 涉及代码：prisma/schema.prisma、src/audit/、src/identity/{user,group}-store.js、
  src/http/routes/{accounts,audit}.js、src/agent/run-service.js、src/cron/scheduler.js、
  src/telemetry/run-diagnostics.js、src/index.js
