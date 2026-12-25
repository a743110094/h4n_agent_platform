# 003 管理台说明文字被拉伸成大面积空白

**严重性：** 高  
**类型：** 布局 / 通用样式副作用  
**影响页面：** `/admin/usage`、`/admin/menu`  
**审查视口：** `1440 × 900`  
**结论：** 一段通用 `.hint { flex: 1 }` 样式把说明文字撑成整块空白，导致页面内容和表格被推到屏幕底部。
**修复状态：** 已修复（2026-12-26）

## 修复结果

- 通用 `.hint` 改为 `flex: 0 0 auto`，只允许 `.create-foot > .hint` 按需增长。
- 管理台用量提示、菜单说明和其他辅助文案恢复自然高度。
- 新建表单底部说明与按钮仍保持原来的左右布局。

复测：`1440px` 菜单页顶部说明高度由约 `282px` 降为 `36.8px`；用量页说明与表格之间无整屏空白。

## 复现步骤

1. 进入 `/admin/usage`，观察统计卡片和用量表之间的区域。
2. 进入 `/admin/menu`，观察顶部说明和菜单列表之间的区域。

## 实际结果

- 用量页：
  - “有模型还没定价……”提示区域高度约 `211px`。
  - “统计自……”时间范围提示区域高度约 `211px`。
  - 用量表被推到 `y = 601px`，中间出现两段大块空白。
- 菜单页：
  - 顶部说明区域高度约 `282.5px`。
  - 菜单列表从 `y = 384.5px` 才开始，而说明文字本身只有一两行。

实测样式：

```text
.range-note flex: 1 1 0%
.warn-note  flex: 1 1 0%
.menu-note  flex: 1 1 0%
```

## 期望结果

说明文字保持自然高度，内容紧接在统计卡片或页面标题之后，不产生结构性空白。

## 原因分析

- `web/src/pages/AdminPage.vue:2435` 给通用 `.hint` 设置了 `flex: 1`。
- `.ad-body` 是纵向 flex 容器。
- `.menu-note` 和 `.range-note` 同时使用了 `.hint`，于是成为可增长 flex item，平分并占满剩余高度。

## 修复建议

1. 将 `flex: 1` 限制到真正需要的组件，例如：
   ```css
   .create-foot > .hint { flex: 1; }
   ```
2. 让通用 `.hint` 默认 `flex: 0 0 auto`。
3. 或在 `.ad-body > .hint` 上显式设置 `flex: none`。

## 验收标准

- `/admin/usage` 的说明文字与表格之间间距不超过正常设计令牌范围（例如 16–24px）。
- `/admin/menu` 的说明文字与菜单列表间无超过 40px 的无意义空白。
- 新建表单底部按钮仍保持靠右对齐。

## 证据

![003-admin-usage-flex-gap](./screenshots/003-admin-usage-flex-gap.png)
![003-admin-menu-flex-gap](./screenshots/003-admin-menu-flex-gap.png)

### 修复后

![003-fixed-admin-menu](./screenshots/fixed-003-admin-menu-1440-dark.png)
