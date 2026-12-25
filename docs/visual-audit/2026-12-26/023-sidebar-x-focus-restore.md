# 023 侧栏 X 关闭后焦点未回到触发按钮

**严重性：** 中  
**类型：** 可访问性 / 焦点管理  
**状态：** 已修复

## 问题

Esc 和遮罩通过外壳统一关闭抽屉并恢复焦点，但侧栏 X 直接修改 `mobileSidebarOpen`，焦点留在已隐藏的关闭按钮上。

## 修复

- `AppSidebar` 在移动端发出 `request-close`。
- `App.vue` 统一执行 `closeMobileSidebar()`，负责关闭、恢复 body 滚动和聚焦“会话”按钮。

## 验证

新增 App 级 Chrome 用例：打开抽屉后点击 X，断言抽屉关闭、`body.style.overflow` 恢复、焦点回到 `.mobile-nav-btn`；同时覆盖 Shift+Tab 焦点不逃逸。
