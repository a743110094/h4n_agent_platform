# Design: 管理台审计台账（前端）

## 状态形状：按模式分槽
审计页两种模式的数据互不相干，切换页签不能把另一边的筛选、页码、列表冲掉。因此 `state` 上按 `'operations' | 'taskRuns'` 分槽：

- `adminAuditMode`：当前模式，默认 `'operations'`。
- `adminAuditFilters[mode]`：该模式的筛选对象（文本 / 下拉 / datetime-local 原值）。
- `adminAuditItems[mode]`、`adminAuditTotal[mode]`、`adminAuditPage[mode]`：服务端返回的当前页与总数。
- `adminAuditPageSize`：两种模式共用 20（契约默认值，也是需求给定的 pageSize）。
- `adminAuditLoading[mode]`、`adminAuditNote[mode]` + `adminAuditNoteWarn[mode]`：加载态与提示；失败时**保留上次列表**，只换提示。
- `adminAuditLoaded[mode]`：该模式是否已成功取过数 —— 切页签时"首次进入才请求"靠它，来回切不重复打接口。
- `adminAuditDetail[mode]`：`id -> 详情` 缓存；`adminAuditDetailLoading` / `adminAuditDetailError` 记录当前这一次详情请求；`adminAuditOpen` 是当前展开的 `${mode}:${id}`。

## 第三种模式：系统配置

`admin.settings.*` 事件（PR #22）只落在 `ap_audit_event`，`ap_admin_audit_operation` 的
`OBJECT_TYPES` / `ACTIONS` 白名单没有配置项 —— 台账写入点根本没有覆盖它。两条路：

1. 改后端，把配置变更也写进台账（需要新增 objectType/action、改写入点、改 PR #23）。
2. 复用旧 `/v1/admin/audit`（`ap_audit_event`，PR #23 明确保留不动）。

选 2：那条接口本来就是"谁调了哪个管理接口"，配置变更正是这个形状；它的
`actor` / `action` / `target` / `result` / `ipAddress` 已经能回答"谁改了哪一项"。
代价是没有 before/after（配置项的前后值不在 `ap_audit_event` 里），界面上如实说明。

它与前两种的差异，都在 store 里收口：

| | operations / taskRuns | settings |
|---|---|---|
| 端点 | `/v1/admin/audit/{operations,task-runs}` | `/v1/admin/audit` |
| 分页 | `page` / `pageSize`，回 `total` | 游标，只认 `limit`，无 `total` |
| 筛选键 | `operator` / `startTime` / `endTime` | `actor` / `from` / `to` |
| 详情 | 另有一次详情请求 | 无（列表项已含全部字段） |

翻页：`limit = page × pageSize + 1`，多要一条当哨兵，前端 `pageAuditEvents` 切片。
翻到第 3 页会重取前 41 条 —— 配置变更是低频操作，这比维护游标栈便宜得多。
服务端 `limit` 上限 200，所以第 10 页之后前缀取不满，`hasNext` 自然变 false。

`openAuditDetail('settings', id)` 只切展开态、**不发请求**：发出去会打到
`/v1/admin/audit/operations/{id}`，拿一条 event id 去查台账主键，结果是个
莫名其妙的 404。

## 请求参数
`web/src/lib/audit.js:auditFilterParams(mode, filters)` 是唯一的拼参入口：按模式白名单取键、`trim`、空串不传、`datetime-local` 转 ISO UTC；`operations` / `taskRuns` 带上 `page` / `pageSize`，`settings` 带 `limit`（旧接口不认前两个，静默忽略）。纯函数、不 import 任何模块，便于 `node:test` 直接跑。

时间：`datetime-local` 是浏览器本地时间（无时区），用 `new Date(value)` 解析后 `toISOString()` 转 UTC。解析失败的串直接丢弃 —— 发一个 `Invalid Date` 出去只会换来 400。

## 交互
- 文本筛选（`operator`、`object`、`taskId`、`actor`）走 250ms 防抖，与现有 `setUserSearch` 同节奏；下拉与时间 `change` 立即请求。
- 任何筛选变化把该模式 `page` 重置为 1；`setAuditPage` 只翻页。
- `openAuditDetail(kind, id)` 命中缓存直接展开；未命中才请求；失败只记错误、不写缓存，于是再点一次就是重试。`closeAuditDetail()` 清空展开态与错误。`settings` 模式只切展开态、不发请求（理由见上一节）。

## 详情渲染
`diffBeforeAfter(before, after)` 合并两侧键名并稳定排序（字典序），返回 `[{ field, before, after }]`；`null` / 缺省都保留为 `null`，由界面显示 `—`。对象、数组值用 `JSON.stringify` 展示，避免 `[object Object]`。

## 可访问性
每个筛选控件有 `aria-label`；详情按钮带 `aria-expanded`；加载用 `role="status"` + `.spinner`；错误用 `role="alert"` + `.note.warn`，与页面既有风格一致。

## 风险
- 后端两个端点尚未合并进 `develop`：前端按契约实现，集成联调待后端合入；期间只能做构建、lint 与纯函数单测验证。
- 时区：列表时间由 `formatDateTime` 按浏览器本地时区显示，筛选时间按本地输入转 UTC 发出；服务端按 UTC 比较。跨时区使用时"筛选边界"与"显示"是一致的，但与用户心里的 UTC 值可能差一个时区，属既有约定。
