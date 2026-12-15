## 1. 数据模型
- [x] `ap_admin_audit_operation` 新表 + 四个索引（created_at / operator / object / action）。
- [x] `ap_cloud_task_run` 增 task_type / task_id / task_name / triggered_by（可空，老数据不回填）。
- [x] 迁移 `20261214160000_admin_audit`，在真实 PostgreSQL 上 `migrate deploy` 通过且无 drift。

## 2. 写入点
- [x] 角色变更 / 禁用 / 启用 / 改分组 / 删分组批量退回：user-store 内部写（拿到改前改后，逐对象）。
- [x] 分组额度变更：group-store 内部写，逐字段、值真的变了才写。
- [x] 操作者由路由传入（store 没有请求上下文）；缺操作者不写并告警。
- [x] 定时任务运行：scheduler 把 task 上下文交给 run-service，落进运行主表。
- [x] 失败原因：run-service 把 AppError.message 交给 diagnostics.finish，脱敏 + 截断后落库。

## 3. 查询接口
- [x] `GET /v1/admin/audit/operations`（operator / objectType / object / action / startTime / endTime / page / pageSize）。
- [x] `GET /v1/admin/audit/operations/{id}`（+ before / after）。
- [x] `GET /v1/admin/audit/task-runs`（taskId / taskType / status / operator / startTime / endTime）。
- [x] `GET /v1/admin/audit/task-runs/{id}`（+ errorCode / traceId）。
- [x] 管理员判定沿用现有 `role === 'admin'`；非法枚举与非法时间回 400。

## 4. 验证
- [x] `npm run check:isolation`、`npm run lint`（改动文件零告警）、`npm test`（1468 通过）。
- [x] 行为用例覆盖：每类变更写记录、值未变不写、失败不写、批量逐对象、失败任务存原因、
      筛选 + 分页、详情、越权（401/403）、脱敏与截断。

验证边界：未在真实 PostgreSQL 上跑行为用例（CI 无库）；迁移与 Prisma 查询合法性已用临时
PostgreSQL 实例单独验证（`migrate deploy` + 真实 client 调所有查询路径）。
