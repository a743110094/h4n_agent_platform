# 002 管理员用量页顶栏在 1440px 溢出

**严重性：** 高  
**类型：** 管理台布局 / 工具栏拥挤  
**影响页面：** `/admin/usage`  
**审查视口：** `1440 × 900`  
**结论：** 顶部导航、统计、搜索、维度和时间筛选全部挤在一行，实际已经重叠/裁切。
**修复状态：** 已修复（2026-12-26）

## 修复结果

- 管理台顶栏在 `≤1600px` 拆为两行：第一行保留返回、标题和主导航，第二行放当前页统计、搜索、筛选和操作。
- `≤860px` 时搜索框独占一行，维度与时间筛选保持横向可读。
- 导航不再被压缩成竖排文字，且保留横向滚动作为极窄屏兜底。

复测：`1440px` 顶栏高 `88.5px`，`nav.scrollWidth == nav.clientWidth == 1180`；`768px` 顶栏分层后 `nav.scrollWidth == nav.clientWidth == 736`，页面无横向溢出。

PR 复审进一步把分层断点提高到 `1720px`，并补测 `1601px` 与 `1721px`，详见 [014](./014-admin-toolbar-1601-breakpoint.md)。

## 复现步骤

1. 以管理员身份打开 `/admin/usage`。
2. 使用 1440 × 900 视口。
3. 观察顶栏右侧的“按用户 / 按模型 / 近 7 天 / 近 30 天 / 全部”筛选项。

## 实际结果

- 顶栏导航容器需要约 `641px`，实际只有 `533px`，`Token 用量`、`连接器`、`智能体市场` 等入口被裁切。
- 右侧控件容器只有 `438px` 可用，但内容需要同时在固定高度的顶栏中排下。
- 筛选项实际边界为 `y = -5.5` 到 `58.5`，而顶栏高度只有 `53px`，上下都被裁切。
- 按钮被压到 30–42px 宽，文字出现逐字竖排。

实测 DOM 数据：

```text
nav.clientWidth: 533
nav.scrollWidth: 641
head-right: 438px
ranges rect: y -5.5 → 58.5, height 64
```

## 期望结果

- 1440px 宽度下所有导航和筛选项完整可读。
- 不出现文字竖排、重叠、负坐标或垂直裁切。
- 页面标题、导航、搜索、筛选和操作按钮有明确分组。

## 原因分析

- `web/src/pages/AdminPage.vue:2189` 的 `.ad-head` 固定为单行高度。
- 导航 `.tabs` 不换行，只能内部横向滚动。
- 用量页又追加维度、时间范围、搜索、刷新等大量控件。
- 仅到 `@media (max-width: 1280px)` 才允许换行，1440px 已被媒体查询排除，但仍容纳不下全部内容。

## 修复建议

优先方案：把管理台顶栏拆成两层。

1. 第一行：返回、标题、主导航。
2. 第二行：当前页统计、搜索、筛选、刷新和主操作。
3. 或提高换行断点到 1520px，并给 `.head-right` 设置 `flex-wrap: wrap` 和最小宽度。
4. 对导航提供横向滚动渐隐提示，避免直接裁切。

## 验收标准

- 1440px、1366px、1280px 均无控件越界。
- `nav.scrollWidth <= nav.clientWidth`，或明确显示可横向滚动。
- 所有筛选按钮保持单行文字。

## 证据

![002-admin-usage-toolbar-overflow](./screenshots/002-admin-usage-toolbar-overflow.png)

### 修复后

![002-fixed-admin-usage-dark](./screenshots/fixed-002-admin-usage-1440-dark.png)
![002-fixed-admin-usage-light](./screenshots/fixed-002-admin-usage-1440-light.png)
![002-fixed-admin-usage-tablet](./screenshots/fixed-002-admin-usage-768-light.png)
