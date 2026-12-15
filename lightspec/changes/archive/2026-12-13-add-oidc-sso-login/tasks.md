## 1. 数据层：系统配置表
- [x] 1.1 `prisma/schema.prisma` 增 `SystemSetting` model，生成 migration `add_system_settings`，种子已知配置行（module/code/defaultValue/required/secret/description）。
- [x] 1.2 新增 `src/settings/store.js`：启动 load 全表进内存、`get/set`、必填与类型校验、敏感项走 `secret-box` 加密 + `maskKey` 掩码、写入刷新缓存。

## 2. 配置与开关
- [x] 2.1 `src/config.js` 的 auth 增 `passwordEnabled` / `oidcEnabled`（读 settings，回落按旧 `AUTH_MODE` 推导）与 OIDC 参数（issuer/clientId/clientSecret/redirectUri/scopes/usernameClaim/provisioning）。
- [x] 2.2 `validate()` 增"至少开一种登录方式"校验；调整生产环境规则允许 OIDC；启动日志打印生效来源。

## 3. OIDC 服务端
- [x] 3.1 引入 `openid-client`，新增 `src/identity/oidc.js`：discovery 缓存、`buildAuthUrl()`（state/nonce/PKCE S256）、`handleCallback()`（验 state/nonce、换 token、验 id_token）。
- [x] 3.2 `src/http/server.js` 新增 `GET /v1/auth/oidc/login`（302 到 IdP）、`GET /v1/auth/oidc/callback`（落账号 + 生成一次性短期 code + 302 回前端）、`POST /v1/auth/oidc/exchange`（用一次性 code 换内部 JWT，用后即删），三者加入登录前免鉴权白名单（列举法）。
- [x] 3.3 用户开通：按 sub/email 匹配已有账号；无匹配时按 `provisioning`（auto 建普通用户 / reject 回 403）；禁用账号拒绝。

## 4. 接口与健康检查
- [x] 4.1 管理台配置接口（仅管理员）：按模块读配置（敏感项掩码）、更新配置（校验 + 加密落库 + 刷缓存）、恢复默认值（写回 default_value）。
- [x] 4.2 `healthz.features` 增 `passwordLogin` / `oidcLogin`；`/v1/auth/login` 在密码开关关闭时返回不可用。

## 5. 前端
- [x] 5.1 `state.js`/`route.js` 增 `settings` 管理 tab；`AdminPage.vue` 增「系统设置」面板，按模块分组渲染，布尔开关 + 敏感项掩码 + 「恢复默认值」按钮，含保存。
- [x] 5.2 `app.js` 启动判断改读 `features.passwordLogin/oidcLogin`；`LoginOverlay.vue` 渲染密码表单和/或「SSO 登录」按钮（跳 `/v1/auth/oidc/login`）。

## 6. 验证
- [x] 6.1 单测：settings 读写/默认回落/敏感掩码；OIDC 回调 state/nonce 不匹配拒绝、provisioning auto/reject 分支；至少开一种的启动校验。
- [x] 6.2 跑 `npm test`、前端 `web:build`、`lightspec validate add-oidc-sso-login --strict`。
