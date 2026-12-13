## Why
「用户 id」这一项目前只能靠 `auth.oidc.username_claim` 挤进**本地 username**：本地 username 是主键、受唯一约束、只允许 ASCII 且不可变，而 IdP 那个稳定标识（`sub`）今天只以 `sha256(issuer, sub)` 的形式存在绑定索引里，明文没有落到账号记录上。结果是：运维想按 IdP 的用户 id 反查本地账号、想核对某人到底绑的是哪个 subject，只能翻索引哈希或去 IdP 端比对。

所以需要账号记录上的第三个独立字段 `oidcId`，以及它从哪个 claim 取的配置。

## What Changes
- 系统配置新增 `auth.oidc.id_claim`（默认 `sub`，留空＝不映射）。
- 账号记录新增**独立** `oidcId` 字段；每次 OIDC 登录按该 claim 写入/刷新。
- `toPublicUser`、`/v1/auth/me`、管理台用户列表带出 `oidcId`（只读）。
- 身份绑定**不变**：仍是 `(issuer, sub)` 的 sha256，`oidcId` 只用于展示与排查，不参与匹配。
- 无 DDL、无迁移：账号记录存在 `ap_kv.payload`（JSON），加字段即加键。

## Impact
- 代码：`src/settings/store.js`、`src/config.js`、`src/identity/oidc.js`、`src/http/server.js`、`src/identity/user-store.js`、`web/src/pages/AdminPage.vue`
- 数据：`ap_kv` 中 `accounts` 的 payload 新增 `oidcId` 键；不回填历史数据（老记录读作空串）
- 兼容：未配置或 IdP 不返回该 claim 时行为与今天一致
