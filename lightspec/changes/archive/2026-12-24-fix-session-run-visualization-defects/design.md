## 1. Backend data

事件计数是这次可视化的地基，但它之前只由 `test/session-observability.test.js` 覆盖 —— 那条测试需要外部数据库（`OBSERVABILITY_TEST_DATABASE`），默认跳过。也就是说本地跑 `npm test` 时，这条路径是没有检查的。

**决定**：补一条不依赖数据库的假客户端测试，直接打 `diagnostics.session()`：

- 假客户端实现 `$queryRaw` / `$transaction` / `cloudTaskRun.findMany` / `cloudSessionEntry.findMany` / `runEvent.groupBy`。
- 断言 `eventCounts` 的形状是 `{ runId: { eventType: count } }`，没有事件的轮次不出现在里面（前端按 0 显示）。
- 断言 `groupBy` 只被问到本页那几轮，别人的轮次不会进计数。

**关于 owner 过滤**：`runEvent.groupBy` 只按 `runId in [...]` 过滤，没有再带 `run: { username, sessionKey }`。`CloudTaskRun.runId` 是主键，`RunEvent.runId` 是指向它的外键，所以 runId 全局唯一 —— 按 runId 过滤就等于按归属过滤。这里刻意不加关系过滤：多带一个条件不会多一分安全性，只会让查询计划更绕。

## 2. 前端

- **热力矩阵着色**：以前只要计数 > 0 就用同一档颜色，文案却说"颜色越深表示事件越多"。现在按本页最大计数归一（`--heat` 变量 + `color-mix`），最小 0.15 保证 1 和最大值都看得出来。
- **失败行的红色**：`bad` 类带 `!important`，挂在 `<tr>` 上时整行数字全红，0 事件也红。改成只染状态格，整行只留一层淡背景；错误类型的格子单独用 destructive 色。
- **工作台 KPI**：规格里写了"session metrics"，实现里只有会话 key 和条数。补一行 KPI（轮次、台账覆盖、输入/输出/缓存 token、费用）。
- **时间格式**：事件流原本直接打印 `occurredAt`（`2026-12-25T02:10:00.120Z`）。统一用 `toLocaleString`，原始值留在 `title` 里。`RunDiagnostics` 是共享组件，管理台也跟着变，这边一起改。
- **全屏**：`dialog` 的 UA 样式给了 `max-height: calc(100% - 6px - 2em)`，之前只写了 `max-width:none`，所以四周留了缝。改成 `position:fixed; inset:0; width:100%; height:100dvh; max-height:none`，并用 flex 列布局替掉写死的 `height: calc(100% - 74px)`。

## 3. 验证方式

前端没有测试框架，所以直接用浏览器驱动真实组件：临时挂一个 vite harness，把 `@/lib/api.js` 指向假数据，三个视图逐个截图核对，核对完删掉 harness。
