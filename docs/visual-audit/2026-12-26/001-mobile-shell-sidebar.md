# 001 移动端固定侧栏挤压正文

**严重性：** 严重  
**类型：** 响应式布局 / 全局应用外壳  
**影响页面：** 登录后的 `/`、`/agents`、`/artifacts`、`/market`、`/connectors`、`/memory`、`/cron`、`/skills`  
**审查视口：** `390 × 844`  
**结论：** 移动端默认不可用，需要先手动收起侧栏才能看到正文。
**修复状态：** 已修复（2026-12-26）

## 修复结果

- 登录后应用外壳在 `≤1008px` 改为覆盖式会话抽屉，正文始终占满视口。
- 新增移动端顶栏“会话”按钮、遮罩和关闭按钮，支持 Esc 关闭。
- 打开抽屉时正文使用 `inert` 隔离；切换路由、会话、项目或面板时抽屉自动关闭。
- `390px` 下 `/`、`/agents`、`/artifacts`、`/connectors`、`/memory`、`/cron`、`/skills` 均无横向溢出。

复测：`workspace = 390px`，抽屉打开后 `sidebar = 320px`，点击“生态连接器”后抽屉自动关闭且正文恢复可交互。

PR 复审补充修复了焦点循环、焦点恢复、模态语义、背景滚动锁和短视口可达性，详见 [010](./010-mobile-drawer-accessibility.md) 与 [018](./018-mobile-sidebar-short-viewport.md)。

## 复现步骤

1. 使用管理员账号登录。
2. 将浏览器视口设为 `390 × 844`。
3. 依次打开 `/`、`/agents`、`/artifacts`、`/connectors`、`/memory`、`/cron`、`/skills`。

## 实际结果

应用外壳继续使用桌面态的固定侧栏：

- 侧栏宽度为 `272px`。
- 正文区域只剩 `118px`。
- 标题、说明、按钮和卡片被压缩成逐字竖排。
- 对话输入区变成一条窄柱，无法正常阅读或操作。

实测 DOM 尺寸：

```text
viewport: 390px
sidebar: 272px
main:    118px
```

## 期望结果

移动端应优先保证正文可用：

- 侧栏默认收起或改为覆盖式抽屉。
- 正文占满视口宽度。
- 提供清晰的菜单按钮打开侧栏。
- 切换页面后抽屉自动关闭。

## 原因分析

- `web/src/modules/sessions/components/AppSidebar.vue:293` 固定使用 `width: var(--sidebar-w)` 且 `flex-shrink: 0`。
- `web/src/App.vue:188` 的主布局始终是横向 flex。
- 侧栏只有 `prefers-reduced-motion` 媒体查询，没有移动端布局断点。

## 修复建议

1. 增加移动端断点（建议 `max-width: 700px`）：
   - `.sidebar` 改为 `position: fixed; inset: 0 auto 0 0; z-index: ...;`
   - 默认 `translateX(-100%)`，打开时滑入。
   - 正文宽度恢复为 `100%`。
2. 在所有主页面顶栏增加统一的菜单/侧栏开关。
3. 打开抽屉时锁定背景滚动，点击遮罩或切换路由后关闭。
4. 用 375px、390px、430px 三个视口做回归截图。

## 证据

![001-mobile-shell-chat](./screenshots/001-mobile-shell-chat.png)
![001-mobile-shell-agents](./screenshots/001-mobile-shell-agents.png)

### 修复后

![001-fixed-mobile-drawer](./screenshots/fixed-001-mobile-drawer-390-light.png)
