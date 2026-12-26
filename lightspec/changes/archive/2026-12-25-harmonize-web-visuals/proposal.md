# Change: 分批完成全站视觉和谐优化

## Why

2026-12-25 的视觉修复解决了移动端外壳、管理台遮挡、部分表单和三个次级页面的高优先级问题，但没有建立覆盖全部页面、交互态和主题的持续排查方法。后续新增页面和组件仍可能出现间距、层级、密度、圆角、颜色和状态表达不一致。

本次需要在不推翻现有品牌语言、不扩大为全站重设计的前提下，完成一次有证据的全站视觉审计，把共享根因和页面特例拆成可独立验收的前端批次，并用同一套视口、主题和状态矩阵回归。

## What Changes

- 建立页面与界面表面清单，覆盖应用外壳、业务页、管理台页签、表单弹窗、登录与公开页、内嵌对话。
- 先做只读视觉审计，按“确定性缺陷、一致性漂移、层级与密度、主观偏好”归类，并以截图、位置和可测数值记录证据。
- 先修复被多个页面共同引用的令牌、基础控件和布局模式，再按页面批次处理局部问题。
- 把前端工作拆成审计、共享样式、全局外壳、核心任务页、个人与运维页、管理台操作页、管理台基础能力页、表单与公开页、跨页清理和回归批次。
- 每个实现批次只处理已确认的问题，输出同视口、同状态、同主题的修改前后证据；不改变接口、权限、数据模型或业务行为。
- 复用现有 Chrome 回归设施和 LightSpec 的 `web-ui-quality` 能力，不引入新的视觉框架或全站换肤。

## Impact

- Affected specs: `web-ui-quality`
- Affected frontend areas:
  - 全局：`web/src/assets/*`、`web/src/App.vue`、`web/src/components/*`
  - 会话外壳：`web/src/modules/sessions/*`、`web/src/modules/panels/*`、`web/src/modules/account/*`
  - 业务页：`web/src/pages/AgentsPage.vue`、`ArtifactsPage.vue`、`ConnectorsPage.vue`、`MarketPage.vue`、`MemoryPage.vue`、`CronPage.vue`、`SkillsPage.vue`
  - 对话页：`web/src/pages/ChatPage.vue`、`web/src/modules/chat/*`、`web/src/modules/genui/*`
  - 管理台：`web/src/pages/AdminPage.vue`、`web/src/modules/admin/*`
  - 公开与内嵌：`web/src/pages/SharePage.vue`、`MarketPage.vue`、`web/src/modules/account/components/LoginOverlay.vue`、内嵌对话分支
  - 共用弹窗和向导：`AppDialog.vue`、`CreateAgentDialog.vue`、`ArtifactWizard.vue`、`WelcomeDesigner.vue`
- Affected backend code: 无预期变更。若视觉问题缺数据，应单独记录并先确认范围，不在本变更中修改接口。
- Review evidence: 以问题台账和同条件截图进行批次验收；不把大体积截图提交进仓库。
- Verification: 390×844、768×900、1009×900、1440×900，浅色与深色主题，以及各页面适用的加载、空、错误、长文案和大列表状态。
