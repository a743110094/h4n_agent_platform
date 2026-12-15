- [x] `src/settings/store.js`：新增配置项 `auth.oidc.nickname_claim`（module `auth`，type string，default `nickname`，secret false，描述写明「留空＝不映射」）。
- [x] `src/config.js`：`auth.oidc.nicknameClaim` 默认值 `nickname`；`applyAuthSettings` 读取该项。
- [x] `src/identity/oidc.js`：`handleCallback` 按 `nicknameClaim` 取出昵称候选（类型检查 + trim + 去控制字符 + 截断 64），返回给调用方。
- [x] `src/http/server.js`：`resolveOidcUser` 把昵称候选传给 `users.resolveOidc`。
- [x] `src/identity/user-store.js`：`resolveOidc` 在「命中已绑定账号 / 自动开通 / 邮箱链定」三条路径上写入或刷新 `nickname`（claim 缺失不覆盖）；`create()` 接受 `nickname`；`toPublicUser` 暴露 `nickname`（老记录读作空串）。
- [x] `src/http/routes/accounts.js` + `web/src/pages/AdminPage.vue`：管理台用户列表展示昵称，空则显示 username；`/v1/auth/me` 的 `account` 已走 `toPublicUser`，无需额外字段。
- [x] 单测（`test/oidc-nickname.test.js`）：claim 命中写入、claim 缺失保留旧值、未配置该项时记录不含 nickname、中文/超长截断、密码登录账号昵称为空串。
- [x] 手动验证：真实 Keycloak 登录后管理台看到昵称；改 IdP 显示名后重新登录，昵称跟着变。
- [x] `web/src/stores/app.js` 的 `identityName()` 优先取 `account.nickname`：侧栏左下角那处身份标签从登录名改为昵称（空则回退 username）。

验证边界：单测使用模拟存储与 mock IdP；真实 PostgreSQL 部署与 Keycloak 端到端联调仅做手动验证。
