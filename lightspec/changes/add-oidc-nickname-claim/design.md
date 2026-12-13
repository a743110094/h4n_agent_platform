## 上下文
账号不在 SQL 表里：`src/persistence/storage.js` 的 `globalMap('accounts')` 落到 `ap_kv`（`collection='accounts'`，`payload` 是 JSON）。所以「给表加字段」在这里等价于「给 payload 加一个键」，不需要 Prisma 迁移，也没有回填脚本。

## 决定

### 1. 加真字段，不用别的字段顶替
账号记录新增 `nickname` 键，独立于 `username` / `email` / `trustedEmail`。
- 不用 `email` 顶替：邮箱可能为空（管理员创建的账号从来没有），且它是身份匹配的依据之一（`user-store.js:443` 的 `eligible()`），混进展示名会让登录匹配逻辑变得不可推理。
- 不用 `username` 顶替：username 是**主键**（`ap_kv.id`）且受唯一性约束，昵称可重复、可带中文、可随时改。
- 老记录没有这个键 → `nickname: record.nickname || ''`，与 `activated` 的宽容写法同构（`toPublicUser` 已有先例）。界面显示名由**展示层**回退到 username，不是把 username 写进 nickname。

### 2. 配置项默认 `nickname`
`auth.oidc.nickname_claim` 默认 `nickname`（OIDC 标准短名 claim）；留空串＝显式关闭映射。Keycloak 用户若只填了 First/Last name，IdP 给的是 `name`（全名），把这一项改成 `name` 即可——**不写死 fallback 链**（不自动从 `nickname` 退到 `name` 再退到 `preferred_username`）：静默回退会让人以为配错了也能work，出问题时无法解释「昵称到底来自哪个 claim」。

### 3. 每次登录刷新，但 claim 缺失不覆盖
- claim 有值 → 写入记录（IdP 是昵称的唯一真相，改名后本地下次登录即同步）。
- claim 缺失/空/非字符串 → **保持记录里已有的 nickname 不动**。清空会把一次 IdP mapper 故障放大成"所有人昵称消失"。
- 显式清空留给管理台（本变更不做编辑入口，只读展示）。

### 4. 边界：昵称不参与任何判定
不进 `username` 唯一性、不参与邮箱匹配、不参与鉴权与角色、审计 actor 仍记 `username`（改昵称不能让日志里的人变成另一个）。字符处理：`trim()` → 去 C0 控制字符 → 截断 64；**不做 ASCII 白名单清洗**（与 username 的 `.replace(/[^A-Za-z0-9._-]/g,'')` 不同，昵称要留中文）。

## 替代方案与否决理由
- **在 `oidc.js` 里 fallback 到 `preferred_username`**：等于让昵称和 username 同源，改名即改登录名，否决。
- **只在开通时写一次**：IdP 改名后本地永远停在旧名，且无法解释"为什么改不了"，否决（代价只是每次登录多写一次记录，OIDC 登录本来就是低频写）。
- **给账号建真 SQL 列**：要新表 + migration + 全链路读写改造，收益与 payload 加键相同，否决。真要做是另一个变更。

## 风险
- `nickname` 值来自 IdP，按不可信输入处理（类型检查 + 截断），绝不拼进 HTML（前端 VDOM 已转义，管理台不加 `v-html`）。
- 未配置该项的部署零影响；配错 claim 名只是昵称为空，不影响登录。
