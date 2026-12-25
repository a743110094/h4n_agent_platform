# 026 热力矩阵行选择语义不完整

**严重性：** 低  
**类型：** ARIA / 键盘可访问性  
**状态：** 已修复

## 问题

可聚焦 `<tr>` 上使用 `aria-selected`，但表格没有声明 grid/row/gridcell 语义，屏幕阅读器表现可能不一致。

## 修复

- 热力矩阵声明为 `role="grid"`。
- 表头、行和数据单元格补齐 `columnheader`、`row`、`rowheader`、`gridcell`。
- 行采用 roving `tabindex`，支持 ArrowUp/Down、ArrowLeft/Right、Home/End 移动焦点，并保留 Enter/Space 选择和 `aria-selected` 状态。

## 验证

浏览器用例验证 `0,-1,-1` / `-1,0,-1` 的 roving 状态、方向键、Home/End、Enter、焦点位置及详情按钮出现。
