## Context
现有认证：`AUTH_MODE=password|dev`（`src/config.js`），password 登录成功用 `signToken` 签 HS256 自签 JWT（`src/identity/password-auth.js`，带 `tokenVersion`），之后每个请求走 `identity.resolve` + `Authorization: Bearer`（`src/identity/index.js`、`src/http/server.js` 的 `subject = await identity.resolve(req)`）。账号存在 `user-store.js`。前端 `LoginOverlay.vue` 仅在 `state.needLogin` 时显示，`app.js` 启动判断写死 `authMode === 'password'`。

## Goals / Non-Goals
- Goals：标准 OIDC 登录；两个独立落库开关（密码 / OIDC）可同时开；开通策略可配 auto|reject；角色平台管；回调地址显式配置。
- Non-Goals：不采纳 IdP 角色映射；不做 SAML；不替换内部 JWT 机制；不重新设计登录后的鉴权链路。

## Decisions

### 1. 系统配置表 `system_settings`
新 Prisma model：
```
model SystemSetting {
  id          BigInt   @id @default(autoincrement())
  module      String   @db.VarChar(32)   // 所属模块，如 auth
  code        String   @db.VarChar(64)   // 配置编码，如 auth.oidc.enabled
  value       String   @db.Text          // 当前配置值（敏感项为密文）
  defaultValue String  @map("default_value") @db.Text  // 默认值
  required    Boolean  @default(false)
  secret      Boolean  @default(false)   // 敏感项，读接口掩码
  description String?  @db.Text
  updatedAt   DateTime @default(now()) @updatedAt @map("updated_at")
  @@unique([module, code], map: "uk_module_code")
  @@map("system_settings")
}
```
为什么用表而非 env：需求明确"必须落库、允许后台改"，且希望运行期可切换，不用重启。为什么 `value` 用 Text 而非类型列：配置值先统一按字符串存，读写层按 schema 里的类型（bool/enum/string/secret）解析，避免每加一项就改表。
- 新增 `src/settings/store.js`：`load()` 启动读全表填内存 Map，`get(code)` 走内存，`set(code, value)` 校验 → 加密（敏感）→ upsert → 刷缓存。
- 种子：migration 里为已知 code 插入行（含 defaultValue/required/secret/description）；没入库的 code 走代码内 DEFAULT 常量。

### 2. 登录开关落库并接入配置
`src/config.js` 的 `auth` 增加从 settings 读取的 `passwordEnabled` / `oidcEnabled`。兼容：若 settings 无值，则按旧 `AUTH_MODE` 推导（password→密码开、OIDC 关；dev→dev 模式）。`validate()` 增加"至少开一种"。生产环境规则调整：允许 OIDC 开启的部署（dev 仍禁止于生产）。

### 3. OIDC 用 `openid-client` 而非自造
`openid-client`（v6）提供 discovery、PKCE、authorize URL 构造、code 换 token、id_token 验签（JWKS/iss/aud/exp/nonce）。验签是安全边界，自造 JWT 校验易踩 alg=none / 未校验 aud / JWKS 轮换等坑。这是唯一新增依赖。
- `src/identity/oidc.js`：懒加载 discovery（issuer 配置后缓存 client），暴露 `buildAuthUrl()`、`handleCallback()`。
- state/nonce 用一次性签名 Cookie 携带（复用现有 SESSION_SECRET 类似逻辑或单独 cookie），回调比对后清除。

### 4. 复用 signToken，登录后零改动
回调验签成功 → 按 sub/email 匹配或创建账号（provisioning 策略）→ `signToken(username, identity.passwordSecret, ttl, tokenVersion)` 签同一套内部 JWT → 通过重定向把 token 交回前端（一次性 code 或直接 set 到前端可读方式），之后 `/v1/auth/me`、Bearer 鉴权、角色、限流全部复用，**不改** `identity.resolve` 的 password 分支。

### 5. 登录白名单 + 前端渲染
- `server.js` 的登录前免鉴权白名单新增 `/v1/auth/oidc/login`、`/v1/auth/oidc/callback`、`/v1/auth/oidc/exchange`（列举法，不是前缀）。
- 回调成功后，服务端不把 JWT 放进 URL，而是生成一个一次性、短期（如 60s）、单用的 `code`，302 回前端 `/?oidc_code=...`；前端调 `POST /v1/auth/oidc/exchange` 用 code 换内部 JWT，再走既有 `setAuthToken`。code 存进程内 Map（带 TTL + 用后即删），换取后立即失效。
- `healthz.features` 增加 `passwordLogin` / `oidcLogin` 布尔。`app.js` 启动判断从 `authMode==='password'` 改为读 features；`LoginOverlay.vue` 据此渲染密码表单和/或「SSO 登录」按钮（按钮 302 到 `/v1/auth/oidc/login`）。
- 管理台新增「系统设置」tab（`ADMIN_TABS` 增 `settings`），前端 `AdminPage.vue` 增加设置面板，按模块分组渲染，布尔用开关、敏感项只显示掩码，每项提供「恢复默认值」按钮（写回 default_value）。

### 6. 敏感项加密
复用 `src/credentials/secret-box.js` 的 `createSecretBox` + `maskKey`（已有 LLM_CONFIG_SECRET 机制），对 `secret=true` 的配置项加密入库、读接口掩码。

## Risks / Trade-offs
- `openid-client` 引入新依赖与 discovery 网络依赖：issuer 不可达时登录发起失败 → 明确报错，不影响密码登录。
- 系统配置表 vs env 双来源：明确"settings 优先，env 仅作旧兼容推导"，避免两处打架；启动日志打印生效来源。
- 回调 token 交付方式需防泄漏：优先用一次性短期 code 换 token（或 httpOnly cookie + 前端凭证明文模式下已有 Bearer 机制），按现有前端 `setAuthToken` 存储方式对齐。

## Migration Plan
1. Prisma migration 建 `system_settings` 表 + 种子已知配置行。
2. 配置/settings 模块、OIDC 模块、路由、healthz。
3. 前端设置页 + 登录页按钮 + 启动判断。
4. 旧部署升级：settings 空 → 按 AUTH_MODE 推导，行为不变。

## Open Questions
- （已定）回调 token 交付：一次性短期 code 换 token（见决策 5）。
- （已定）系统设置页提供「恢复默认值」按钮（见决策 5）。
