- [x] `src/settings/store.js`：新增配置项 `auth.oidc.id_claim`（module `auth`，type string，default `sub`，secret false，描述写明「留空＝不映射；默认 sub」）；`applyAuthSettings` 映射到 `config.auth.oidc.idClaim`。
- [x] `src/config.js`：`auth.oidc.idClaim` 默认 `sub`。
- [x] `src/identity/oidc.js`：`handleCallback` 按 `idClaim` 取出外部 ID（字符串类型检查 + 去控制字符 + trim + 截断 128），与 `sub` 一起返回；`sub` 缺失仍然报错。
- [x] `src/http/server.js`：`resolveOidcUser` 把外部 ID 传给 `users.resolveOidc`，并在回调处传 `idClaim`。
- [x] `src/identity/user-store.js`：`resolveOidc` 三条成功路径写入/刷新 `oidcId`（claim 缺失不覆盖）；`create()` 接受 `oidcId`；`toPublicUser` 暴露 `oidcId`（老记录读作空串）。
- [x] `web/src/pages/AdminPage.vue`：用户列表加「外部 ID」列（空显示 `—`，只读，不进编辑表单）。
- [x] 单测：`id_claim='sub'` 默认写入、配成其它 claim 写入、claim 缺失保留旧值、未配置时不写、超长截断、`oidcId` 不影响身份匹配与唯一性。
- [x] 手动验证：真实 Keycloak 登录后管理台看到外部 ID；把 `id_claim` 改成 `email` 重新登录，值随之变化。

验证边界：单测使用模拟存储与 mock IdP；真实 PostgreSQL 与 Keycloak 端到端仅手动验证。
