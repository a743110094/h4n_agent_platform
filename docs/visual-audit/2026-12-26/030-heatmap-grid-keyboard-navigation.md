# 030 热力矩阵声明为 grid 但缺少网格键盘导航

**严重性：** 中
**类型：** ARIA / 键盘可访问性
**状态：** 已修复

## 问题

热力矩阵已声明 `role="grid"`，行也带有 `aria-selected`，但所有行都可通过 Tab 进入，缺少 roving `tabindex`、方向键、Home/End 和焦点移动。语义声明与实际键盘模型不一致，屏幕阅读器和键盘用户无法按 grid 的预期方式浏览。

## 修复

- 热力矩阵采用 roving `tabindex`：当前选中行只有一个 `0`，其余为 `-1`；未选择时首行为入口。
- ArrowDown/ArrowRight 移到下一行，ArrowUp/ArrowLeft 移到上一行，Home/End 移到首尾。
- 方向键移动同步 `aria-selected`，并把焦点放到目标行。
- Enter/Space 保持选择当前行并显示详情入口。
- 回归覆盖初始 tabindex、上下方向键、Home/End、Enter、选中状态和实际焦点位置。

## 验证

`test/session-observability-ui.test.js` 在真实 Chrome 中断言 `0,-1,-1` 到 `-1,0,-1` 的 roving 状态变化，并验证方向键、Home/End、Enter 与详情按钮出现。
