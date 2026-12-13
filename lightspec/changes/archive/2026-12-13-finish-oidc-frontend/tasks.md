## 1. 登录前端
- [x] 1.1 API 增加 OIDC code 兑换调用；启动时处理回调 code/error，成功存 JWT 并继续 boot，清理 URL。
- [x] 1.2 登录 overlay 按 healthz features 显示密码表单和/或 SSO 按钮；仅 OIDC 时不要求用户名/密码。
- [x] 1.3 启动/401 路径按独立登录方式开关判断，保留 dev 兼容。

## 2. 系统设置管理
- [x] 2.1 增加 settings API 与 store 状态/加载/更新/恢复默认值动作。
- [x] 2.2 将 settings 加入 admin route/tab；AdminPage 按模块渲染设置、敏感项不回显明文、支持保存与逐项恢复默认。
- [x] 2.3 后端保证配置变更原子且即时生效；禁止关闭最后一种登录方式，配置变化清理 OIDC discovery 缓存。

## 3. 验证
- [x] 3.1 更新 healthz 能力契约测试；增加登录方式渲染/回调兑换与系统设置管理动作的可运行测试。
- [x] 3.2 运行 `npm test`、`npm --prefix web run build`、`lightspec validate finish-oidc-frontend --strict --no-interactive`。
- [x] 3.3 按 `lightspec validate add-oidc-sso-login --strict --no-interactive` 核对原变更完成度，如实更新原 tasks 状态。
