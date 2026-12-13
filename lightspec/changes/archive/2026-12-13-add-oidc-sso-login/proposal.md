## Why
当前登录只有 `AUTH_MODE=password|dev` 两种，且是环境变量 + 单一枚举，无法接入企业 IdP，也不能"密码登录和 SSO 同时开 / 各自关"。需求要求支持标准 OIDC SSO，并提供两个可切换的开关（是否开启 OIDC、是否开启密码登录）。用户明确要求：这两个开关必须落库到后台系统配置表管理，不允许用环境变量；OIDC 用户"平台没有账号时"的行为也要可配置（自动建普通用户 / 直接 403）；角色仍由平台管理，OIDC 只负责认证身份；回调地址显式配置。

## What Changes
- 新增「系统配置」能力：一张 `system_settings` 表（所属模块 / 配置编码 / 配置值 / 默认值 / 是否必填 / 是否敏感 / 描述），服务端加载 + 内存缓存 + 后台接口读写 + 管理台「系统设置」页。
- 新增「OIDC 登录」能力：`GET /v1/auth/oidc/login`（生成 authorize URL，带 state/nonce/PKCE）与 `GET /v1/auth/oidc/callback`（校验 state、换 code、验 id_token → 落账号 → 签发与现有密码登录**同一套**内部 JWT）。
- 认证开关改为两个独立布尔配置：`auth.password.enabled`、`auth.oidc.enabled`（存在系统配置表，非环境变量），可同时开。至少开一个否则启动校验报错。
- OIDC 用户开通策略配置：`auth.oidc.provisioning = auto | reject`（自动建普通用户 / 平台无此账号直接 403）。
- 角色由平台管理：OIDC 只解决"你是谁"，JIT 建号默认 `user`，角色仍走现有管理台。
- `healthz.features` 暴露 `passwordLogin` / `oidcLogin`，登录页据此渲染密码表单和/或「SSO 登录」按钮。
- OIDC 端点参数（issuer / client_id / client_secret / redirect_uri / scopes / username claim）存入系统配置表；`client_secret` 标记为敏感，接口只回掩码。
- 现有 `AUTH_MODE` 语义保留兼容：`dev` 模式不变；`password` 视为"密码登录开、OIDC 关"的旧等价。

## Impact
- 影响：认证链路（`src/config.js`、`src/identity/*`、`src/http/server.js` 的登录白名单与 `identity.resolve`）、新增路由模块、Prisma schema + migration、管理台前端（新增设置页 + 登录页按钮）、`healthz` 契约。
- 新增唯一依赖：`openid-client`（id_token 验签/发现属于安全边界，不自造）。
- 不影响：登录成功后的鉴权中间件、Bearer、`tokenVersion`、角色、限流、账号存储等既有逻辑（OIDC 复用 `signToken` 签发同一套 JWT）。
- 破坏性：无。现有 password 部署升级后行为不变（默认两开关按旧 `AUTH_MODE` 推导）。
