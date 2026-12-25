# 017 会话观测键盘语义不完整

**严重性：** 中  
**类型：** 可访问性 / 观测视图  
**状态：** 已修复

## 问题

ARIA tab 缺少 roving `tabindex` 和方向键处理；热力矩阵行只能鼠标点击，不能用键盘选择。

## 修复

- 视图标签采用单一 `tabindex=0`，支持左右方向键、Home、End。
- 热力矩阵行采用 roving `tabindex`，ArrowUp/Down、ArrowLeft/Right、Home/End 移动焦点，Enter/Space 选择运行并显示详情入口。
- 表格补齐 `grid/row/rowheader/gridcell` 语义，使 `aria-selected` 可被辅助技术正确理解。
- 增加清晰的 `focus-visible` 轮廓。

## 验证

Orca 浏览器实测 ArrowRight 切换到“异常热力矩阵”并聚焦对应标签；热力矩阵方向键、Home/End 和 Enter 均同步焦点与 `aria-selected`。浏览器回归用例同时覆盖标签正反向导航、roving tabindex、热力矩阵键盘导航和筛选范围空文案。
