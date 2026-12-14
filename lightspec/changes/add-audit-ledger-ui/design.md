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

## 请求参数
`web/src/lib/audit.js:auditFilterParams(mode, filters)` 是唯一的拼参入口：按模式白名单取键、`trim`、空串不传、`datetime-local` 转 ISO UTC、带上 `page` / `pageSize`。纯函数、不 import 任何模块，便于 `node:test` 直接跑。

时间：`datetime-local` 是浏览器本地时间（无时区），用 `new Date(value)` 解析后 `toISOString()` 转 UTC。解析失败的串直接丢弃 —— 发一个 `Invalid Date` 出去只会换来 400。

## 交互
- 文本筛选（`operator`、`object`、`taskId`）走 250ms 防抖，与现有 `setUserSearch` 同节奏；下拉与时间 `change` 立即请求。
- 任何筛选变化把该模式 `page` 重置为 1；`setAuditPage` 只翻页。
- `openAuditDetail(kind, id)` 命中缓存直接展开；未命中才请求；失败只记错误、不写缓存，于是再点一次就是重试。`closeAuditDetail()` 清空展开态与错误。

## 详情渲染
`diffBeforeAfter(before, after)` 合并两侧键名并稳定排序（字典序），返回 `[{ field, before, after }]`；`null` / 缺省都保留为 `null`，由界面显示 `—`。对象、数组值用 `JSON.stringify` 展示，避免 `[object Object]`。

## 可访问性
每个筛选控件有 `aria-label`；详情按钮带 `aria-expanded`；加载用 `role="status"` + `.spinner`；错误用 `role="alert"` + `.note.warn`，与页面既有风格一致。

## 风险
- 后端两个端点尚未合并进 `develop`：前端按契约实现，集成联调待后端合入；期间只能做构建、lint 与纯函数单测验证。
- 时区：列表时间由 `formatDateTime` 按浏览器本地时区显示，筛选时间按本地输入转 UTC 发出；服务端按 UTC 比较。跨时区使用时"筛选边界"与"显示"是一致的，但与用户心里的 UTC 值可能差一个时区，属既有约定。
