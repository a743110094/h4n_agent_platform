## Context
OIDC 后端与 `system_settings` 已经合入 develop，但 UI 未做，旧 healthz 测试也未适配。当前前端由 `state.health` 保存公开能力；登录态存在 localStorage 的 Bearer token；管理台 tab 由 `ADMIN_TABS`、`state.adminTab` 与 `AdminPage.vue` 共同驱动。

## Goals / Non-Goals
- Goals: 完成可工作的密码/SSO 登录入口、OIDC 回调 code 兑换、管理员系统配置 UI、运行时开关约束。
- Non-Goals: 更换内部 JWT 存储或重新设计管理台；增加其他系统配置模块。

## Decisions
- 回调 query 处理放在应用启动的登录前路径，成功 exchange 后复用现有 `setAuthToken` 与 `bootAfterLogin`；不将 JWT 放入 URL。
- 若 code exchange 失败，保留可理解的错误提示并移除 `oidc_code`，避免刷新重复兑换。
- settings 页面复用 `api` 和现有管理台状态/错误提示；服务端提供的 schema 元数据驱动简单表单，secret 只可覆盖或清空，初始掩码不作为新 secret 写回。
- 关闭最后一种登录方法须由服务端拒绝；避免写入数据库后进程进入不可登录状态。启用/修改 OIDC 配置后清理 discovery 缓存。
- 在变更前先验证 admin 角色路由、数据库写入与配置实时覆盖的实际现状；只补必要差异。

## Risks / Trade-offs
- 一个 tab 增加 settings 表单状态；保持局部于 AdminPage/store，不抽象通用配置框架。
- 敏感项掩码在编辑框里可能被误当明文保存；用空值表示不修改，独立提供明确的清空/覆盖操作。

## Migration Plan
无 schema migration。前端部署后使用现有 `/v1/admin/settings` 接口和已存在数据库项。