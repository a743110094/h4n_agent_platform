## 1. 契约与纯函数
- [x] 1.1 `web/src/lib/api.js` 新增 `adminListAuditOperations` / `adminGetAuditOperation` / `adminListAuditTaskRuns` / `adminGetAuditTaskRun`，删除 `adminListAudit`。
- [x] 1.2 新增 `web/src/lib/audit.js`：`auditFilterParams`、`diffBeforeAfter`、`formatAuditDuration`。
- [x] 1.3 新增 `web/test/audit.test.js`：空筛选省略、时间转 ISO、before/after 新增/删除/修改/全 null、耗时格式。

## 2. 状态与动作
- [x] 2.1 `web/src/stores/state.js`：按 `operations` / `taskRuns` 两种模式建审计状态，删除旧 `adminAuditEvents` / `adminAuditLoading` / `adminAuditFilters`。
- [x] 2.2 `web/src/stores/admin.js`：`refreshAuditOperations` / `refreshAuditTaskRuns` / `setAuditMode` / `setAuditPage` / `setAuditFilter` / `openAuditDetail` / `closeAuditDetail`，`setAdminTab('audit')` 加载当前模式；`refreshAudit` 改为刷新当前模式（顶栏刷新按钮仍需要它）。
- [x] 2.3 `web/src/stores/app.js`：导出新动作，登出时清空审计状态。

## 3. 页面
- [x] 3.1 审计区改为「管理操作」「任务运行」子页签。
- [x] 3.2 两套筛选表单（文本防抖、下拉/时间立即）、查询/重置。
- [x] 3.3 两张表格（列按需求）+ 行内详情展开（before/after 对照、task run 字段）。
- [x] 3.4 分页栏：上一页/下一页、第 x/y 页、共 N 条；loading 时禁用。
- [x] 3.5 加载/空/错误状态与可访问性（aria-label、aria-expanded、role=status/alert）。
- [x] 3.6 新增「系统配置」子页签：`admin.settings.*` 事件（PR #22 的写入点）读取旧
      `/v1/admin/audit`，`actor`/`action`/`from`/`to` 筛选，`limit = page × pageSize + 1`
      前缀切片翻页（`lib/audit.js:pageAuditEvents`），展开详情只摊开已取回字段、不发请求。

## 4. 验证
- [x] 4.1 `node --test web/test/audit.test.js` 与 `web/test` 现有测试。
- [x] 4.2 `npm --prefix web run build`、`npm run lint`（改动文件干净；仓库既有 16 条无关错误如实记录）。
- [x] 4.3 `lightspec validate add-audit-ledger-ui --strict --no-interactive`。
- [x] 4.4 提 PR 到 `develop`，观察 CI。
