## Why
OIDC 登录现在只映射了「本地 username」一项（`auth.oidc.username_claim`，默认 `preferred_username`），IdP 里的显示名（`nickname` / `name`）拿不到、也没地方落。结果是所有人的界面上只能看到登录名，很多 IdP 的登录名是工号/unionid 这类无意义串。账号记录里也**没有**昵称字段，用 `email` 或 `username` 顶替都是错的（见 design.md）。

## What Changes
- 系统配置新增 `auth.oidc.nickname_claim`（默认 `nickname`，留空＝不映射），与既有 `username_claim` 平级。
- 账号记录新增**独立** `nickname` 字段；OIDC 登录成功时按该 claim 写入/刷新。
- `toPublicUser`、`/v1/auth/me`、管理台用户列表带出 `nickname`；界面在昵称为空时回退显示 `username`（展示层回退，不写库）。
- 不新增 SQL 表/迁移：账号记录存在 `ap_kv.payload`（JSON），加字段即加键，老记录读作空串。
- 不改：鉴权、唯一性判断、角色映射、审计 actor、登录流程本身。

## Impact
- 代码：`src/settings/store.js`、`src/config.js`、`src/identity/oidc.js`、`src/identity/user-store.js`、`src/http/server.js`、`web/src/pages/AdminPage.vue`
- 数据：`ap_kv` 中 `collection='accounts'` 的 payload 新增 `nickname` 键；**无 DDL 迁移**，不回填历史数据
- 兼容：未配置 `nickname_claim` 或 IdP 不返回该 claim 时行为与今天完全一致
