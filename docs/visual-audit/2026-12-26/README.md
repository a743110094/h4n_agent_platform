# 视觉与 UI 缺陷审查（2026-12-26）

## 审查环境

- 前端：当前分支源码，通过 Vite 开发服务器审查，地址 `http://127.0.0.1:5273`
- 后端：本机运行中的 AgentPod，地址 `http://127.0.0.1:8787`
- 浏览器：Orca 内置浏览器
- 账号：管理员账号，覆盖普通功能和管理员功能
- 视口：桌面 `1440 × 900`、平板抽样 `768 × 900`、移动端 `390 × 844`
- 主题：深色、浅色
- 身份：已登录、匿名访客

## 覆盖范围

| 模块 | 已覆盖状态 | 结论 |
| --- | --- | --- |
| 登录 | 默认、禁用按钮、错误提示、移动端 | 未发现阻断性视觉问题 |
| 对话 | 新对话、历史会话、长工具调用、斜杠命令、模型选择、会话观测、账号抽屉 | 发现 2 个问题；其中工具调用层级已由 #68 修复 |
| 智能体应用 | 市场、我的智能体、新建弹窗 | 发现 1 个问题 |
| 作品 | 列表、新建向导、详情、预览、源码、分享、公开分享页、移动端分享页 | 发现 1 个问题 |
| 作品市场 | 已登录、匿名访客、移动端 | 未发现阻断性视觉问题 |
| 生态连接器 | 前台目录、管理员目录、服务器新增表单、端点白名单 | 未发现阻断性视觉问题 |
| 记忆管理 | 个人记忆列表、新增弹窗、空/满状态 | 未发现阻断性视觉问题 |
| 定时任务 | 空状态、新建弹窗 | 发现 1 个问题 |
| 技能 | 企业内部、来源页签、搜索、导入/导出入口 | 未发现阻断性视觉问题 |
| 管理员账号 | 列表、新建账号、表格操作 | 未发现阻断性视觉问题 |
| 管理员模型 | 列表、添加/编辑表单 | 发现 1 个问题 |
| 管理员分组 | 空状态、新建表单 | 发现 1 个问题 |
| 管理员用量 | 概览、筛选、排行表 | 发现 2 个问题 |
| 审计/诊断/设置/菜单 | 筛选、设置模块、菜单排序 | 发现 1 个问题 |
| 响应式 | 390px 移动端下的对话、作品、连接器、记忆、定时任务、技能、管理台抽样 | 发现 1 个问题 |

## 缺陷清单

| ID | 状态 | 严重性 | 页面 | 缺陷 | 文档 |
| --- | --- | --- | --- | --- | --- |
| 001 | 已修复 | 严重 | 登录后应用外壳 | 移动端侧栏固定占宽，正文仅剩约 118px | [001-mobile-shell-sidebar.md](./001-mobile-shell-sidebar.md) |
| 002 | 已修复 | 高 | 管理员 → Token 用量 | 1440px 下顶栏导航和筛选器互相挤压、文字竖排/被裁切 | [002-admin-usage-toolbar-overflow.md](./002-admin-usage-toolbar-overflow.md) |
| 003 | 已修复 | 高 | 管理员 → Token 用量、菜单 | 通用 `.hint` 在纵向 flex 中拉伸，造成大面积无意义留白 | [003-admin-hint-flex-whitespace.md](./003-admin-hint-flex-whitespace.md) |
| 004 | 已修复 | 高 | 智能体应用 → 新建智能体应用 | 原生 `dialog` 未套设计系统样式，白边、原生控件、排版错位 | [004-new-agent-dialog-unstyled.md](./004-new-agent-dialog-unstyled.md) |
| 005 | 已修复 | 中 | 管理员 → 模型/分组 → 新建表单 | 复选框被错排为居中大列，标签与控件分离 | [005-admin-switch-alignment.md](./005-admin-switch-alignment.md) |
| 006 | 已修复 | 中 | 对话详情 | 长工具调用链曾占据主视线；`origin/develop` #68 已收紧为折叠轨迹，并已回归验证 | [006-chat-tool-trace-hierarchy.md](./006-chat-tool-trace-hierarchy.md) |
| 007 | 已修复 | 低 | 作品 → 新建作品 | 6 个作品类型排成 5+1，代码类型孤立在第二行 | [007-artifact-type-grid-orphan.md](./007-artifact-type-grid-orphan.md) |
| 008 | 已修复 | 低 | 定时任务 | 同一句说明在 hero 和搜索栏下方重复出现 | [008-cron-duplicate-guidance.md](./008-cron-duplicate-guidance.md) |
| 009 | 已修复 | 低 | 对话 → 会话观测 | 指标区信息密度过高、层级弱，未采集状态重复且难以扫读 | [009-session-observability-density.md](./009-session-observability-density.md) |
| 010 | 已修复 | 高 | 移动端应用外壳 | 抽屉缺少焦点循环、焦点恢复、模态语义和背景滚动锁 | [010-mobile-drawer-accessibility.md](./010-mobile-drawer-accessibility.md) |
| 011 | 已修复 | 高 | 对话 → 390px 顶栏 | 会话操作横向溢出，标题被压到 0px | [011-chat-mobile-header-overflow.md](./011-chat-mobile-header-overflow.md) |
| 012 | 已修复 | 高 | 智能体应用 → 新建弹窗 | 创建失败只在聊天页显示 banner，弹窗内没有错误反馈 | [012-agent-create-error-hidden.md](./012-agent-create-error-hidden.md) |
| 013 | 已修复 | 中 | 智能体应用 → 新建弹窗 | 提交中仍可通过 X、遮罩或 Esc 关闭并继续请求 | [013-agent-dialog-busy-close.md](./013-agent-dialog-busy-close.md) |
| 014 | 已修复 | 中 | 管理台 → Token 用量 | 1601px 刚过断点后顶栏再次裁切 | [014-admin-toolbar-1601-breakpoint.md](./014-admin-toolbar-1601-breakpoint.md) |
| 015 | 已修复 | 中 | 对话 → 会话观测 | 超过 50 次运行时 KPI 的“最近运行”可能取到旧记录 | [015-observability-latest-run.md](./015-observability-latest-run.md) |
| 016 | 已修复 | 中 | 对话 → 会话观测 | 事件筛选空状态未说明只搜索已加载事件 | [016-event-filter-scope-copy.md](./016-event-filter-scope-copy.md) |
| 017 | 已修复 | 中 | 对话 → 会话观测 | 视图标签和热力矩阵缺少完整键盘操作 | [017-observability-keyboard.md](./017-observability-keyboard.md) |
| 018 | 已修复 | 中 | 移动端应用外壳 | 短视口和安全区下侧栏底部入口可能不可达 | [018-mobile-sidebar-short-viewport.md](./018-mobile-sidebar-short-viewport.md) |
| 019 | 已修复 | 中 | 测试 / CI | 关键视觉与焦点交互缺少可重复的浏览器回归 | [019-browser-regression-ci.md](./019-browser-regression-ci.md) |
| 020 | 已修复 | 低 | 智能体应用 → 连接器选择 | MCP 目录读取失败后只能关闭弹窗重开 | [020-mcp-catalog-retry.md](./020-mcp-catalog-retry.md) |
| 021 | 已修复 | 高 | 对话 → 761–1008px 顶栏 | 固定侧栏挤压正文，对话操作仍被裁切 | [021-tablet-chat-header-clipping.md](./021-tablet-chat-header-clipping.md) |
| 022 | 已修复 | 高 | 对话 → 390px 顶栏 | 模型选择器被隐藏，移动端无法切换模型 | [022-mobile-model-selector-hidden.md](./022-mobile-model-selector-hidden.md) |
| 023 | 已修复 | 中 | 移动端应用外壳 | 侧栏 X 关闭后焦点未回到触发按钮 | [023-sidebar-x-focus-restore.md](./023-sidebar-x-focus-restore.md) |
| 024 | 已修复 | 中 | 测试 / 验收文档 | 浏览器测试和文档对覆盖范围有过度声明 | [024-browser-test-coverage-claims.md](./024-browser-test-coverage-claims.md) |
| 025 | 已记录 | 低 | 会话观测接口 | `latestRun` 查询缺少包含 `sessionKey` 的复合索引，待真实数据评估 | [025-session-latest-run-index.md](./025-session-latest-run-index.md) |
| 026 | 已修复 | 低 | 会话观测 → 热力矩阵 | 行选择缺少完整 grid/row/gridcell 语义 | [026-heatmap-grid-semantics.md](./026-heatmap-grid-semantics.md) |
| 027 | 已修复 | 低 | 智能体应用 → 新建弹窗 | 成功、取消、重复提交和焦点恢复缺少自动回归 | [027-create-agent-success-paths.md](./027-create-agent-success-paths.md) |
| 028 | 已修复 | 低 | 智能体应用 → 连接器选择 | MCP 重试缺少失败后恢复成功的测试 | [028-mcp-retry-recovery-test.md](./028-mcp-retry-recovery-test.md) |
| 029 | 已修复 | 高 | 移动端应用外壳 → 会话观测 | 观测组件卸载会覆盖路由切换恢复的 body 滚动锁 | [029-observability-scroll-lock-ownership.md](./029-observability-scroll-lock-ownership.md) |
| 030 | 已修复 | 中 | 会话观测 → 热力矩阵 | 已声明 grid，但缺少 roving tabindex、方向键和 Home/End | [030-heatmap-grid-keyboard-navigation.md](./030-heatmap-grid-keyboard-navigation.md) |
| 031 | 已修复 | 中 | 测试 / CI | Chrome 回归仍有固定等待与 Vite 默认端口竞争 | [031-browser-test-isolation.md](./031-browser-test-isolation.md) |
| 032 | 已修复 | 低 | 测试文档 / PR | 测试数量、源码正则、截图证据和 PR 后端改动描述不一致 | [032-documentation-pr-accuracy.md](./032-documentation-pr-accuracy.md) |
| 033 | 已修复 | 中 | 智能体、连接器、作品、作品市场 | 同行卡片不等高、底部信息不齐，作品库长来源会被省略号隐藏 | [033-card-grid-alignment.md](./033-card-grid-alignment.md) |

## 修复与回归结果

- 原始审查 9 项、第一轮复审 11 项、第二轮复审 8 项及最新复审 4 项均已处理；除 025 作为待真实数据评估的性能风险外全部关闭。006 由 `origin/develop` PR #68 修复。
- 移动端 `390 × 844`：登录后 7 个主路由及管理台抽样均无横向溢出；固定侧栏不再挤压正文。
- 平板 `768 × 900`：应用外壳改用覆盖式抽屉；对话顶栏、模型选择和全部会话操作均可达。
- 移动端抽屉：打开后焦点进入关闭按钮，Tab 循环限制在侧栏内，Esc 或切换路由后焦点回到触发按钮；390×400 短视口底部菜单仍可达。
- 平板 `768 × 900`：管理台顶栏按两行/三行自然换行，导航、搜索、筛选和操作互不遮挡。
- 桌面 `1440 × 900` 与 `1601px`：管理台导航 `scrollWidth == clientWidth`，1601px 顶栏正常分层；1721px 单行布局无裁切。
- 对话顶栏：390px 内容区下模型选择器宽 190px、操作区换行后无裁切；768px 全宽抽屉布局同样无裁切。
- 智能体弹窗：创建失败在弹窗内显示 `role="alert"`，提交中禁止关闭和重复提交。
- 会话观测：独立 `latestRun` 保证 KPI 准确；标签支持方向键，热力矩阵采用 roving tabindex 并支持方向键、Home/End 和 Enter/Space；卸载只恢复自己持有的滚动锁。
- 深浅主题：管理台、智能体弹窗、会话观测均完成复测，主题令牌和对比度正常。
- 自动化检查：ESLint、`npm run web:build`、相关 Node 测试均通过；现有 7 个 UI 浏览器 test block 和 3 个会话观测浏览器 test block，并在 CI 自动定位 Chrome，避免浏览器用例静默跳过。
- 浏览器测试稳定性：Chrome 夹具使用条件等待；每组 Vite 服务器关闭 HMR、使用独立缓存目录和动态空闲端口，可并行执行。

## 已确认无阻断问题的重点状态

- 登录页默认态、错误态和 390px 移动端布局正常。
- 作品详情、源码视图、分享面板和公开分享页在桌面/移动端均可用。
- 管理员连接器、系统设置、运行诊断、账号新建在桌面和移动端抽样中未见阻断问题。
- 浅色主题抽查未发现大面积对比度或主题令牌失效。

## 说明

本轮已按 LightSpec `fix-visual-defects` 完成修复。每个问题保留独立文档、原始复现、原因分析和修复结果。一般视觉布局问题保留代表性修复后截图；当问题涉及多种内容状态和多个真实视口时，可复现的真实组件几何断言可作为主要证据，不再额外要求截图。测试、性能和风险类问题仍以自动断言、并行执行结果或风险记录作为证据。
