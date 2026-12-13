# Change: 完成 OIDC 登录与系统设置前端

## Why
OIDC 后端接口和系统设置存储已合入 `develop`，但登录页无法发起/完成 OIDC 登录，管理员也没有界面查看和修改系统配置，导致已合入能力无法实际使用。

## What Changes
- 登录页根据服务端 `features.passwordLogin` / `features.oidcLogin` 独立显示密码登录和 SSO 登录；回调一次性 code 通过 API 兑换 JWT，显示错误并清理 URL 参数。
- 修正启动登录判断，使 OIDC-only 部署可进入登录界面，不能因旧 `authMode=password` 逻辑强制密码登录。
- 管理台增加可深链的「系统设置」tab，按模块渲染配置项，支持布尔/枚举/文本输入、敏感值掩码及恢复默认值。
- 补齐/修复现有后端契约差异和测试，使 settings 更新后立即生效并维持登录开关约束。

## Impact
- Affected specs: `auth-oidc`, `system-settings`（已存在的待完成变更 `add-oidc-sso-login`）
- Affected code: `web/src/modules/account/components/LoginOverlay.vue`, `web/src/stores/app.js`, `web/src/stores/admin.js`, `web/src/stores/state.js`, `web/src/lib/api.js`, `web/src/lib/route.js`, `web/src/pages/AdminPage.vue`，及必要的后端认证/设置接口与测试。
- No schema change expected; this change completes the already merged capability.
