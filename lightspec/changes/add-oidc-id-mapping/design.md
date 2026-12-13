## 取值：默认 `sub`，可配任意 claim

OIDC 里唯一**稳定且保证存在**的用户标识是 `sub`（`handleCallback` 已经在校验它，缺了就拒绝登录）。所以 `auth.oidc.id_claim` 默认 `sub`，留空串＝不映射。

不默认 `unionid` / `employee_no` 这类：它们取决于 IdP 的 mapper 有没有配、scope 里包不包含，默认成它们会让没配 mapper 的部署在日志里刷"拿不到 id"，而 `sub` 永远有。

## 字段：账号记录上的独立 `oidcId`

- 不复用 `oidcBinding.sub`：那里存的是 `(issuer, sub)` 索引的定位信息，是**绑定状态**，语义上属于"这条账号绑给了谁"；`oidcId` 是"这个人对外叫什么 id"，要能被配置（有人就想看工号而不是 UUID）。
- 不复用 `username`：主键 + 唯一约束 + ASCII-only，见 add-oidc-nickname-claim 的 design。
- 长度上限 128（Keycloak 的 sub 是 36 字符 UUID，其它 IdP 常见工号/邮箱形态都短于此），去控制字符后 trim；不做 ASCII 清洗（有人会把邮箱或带 `@` 的 id 放这儿）。

## 写入策略：与 nickname 同构

- 每次 OIDC 登录刷新，值没变不写。
- claim 缺失/空/非字符串 → 保持原值不动（一次 mapper 故障不该抹掉全平台的 `oidcId`）。
- 身份绑定与匹配逻辑**一行不改**：`oidcId` 不参与 `resolveOidc` 的任何分支判断，也不进唯一性约束。两个不同账号配了同一个 `id_claim`（比如都指向 `email`）不会因此冲突——它是展示字段。

## 风险与边界
- `oidcId` 可能等同于 PII（工号/邮箱）：只回给管理员与本人，进不进日志由 logger 的 key 名脱敏兜着（键名 `oidcId` 不含凭据关键词），不写审计。
- 值的来源是不可信输入，按字符串类型检查 + 截断处理。

## 与 nickname 映射（PR #17/#18）合并后的取舍

两者改的是同一批函数，rebase 时做了三处归并，避免出现两套几乎一样的代码：

- `oidc.js` 里两个取值函数合成一个 `pickClaim(claims, claim, max)`，`pickNickname` 退化成 `pickClaim(claims, claim, 64)`；
- `user-store.js` 里 `withNickname` / `withOidcId` 合成 `withClaims(record)`：**同一次登录最多产生一次 update**（两个字段有变化才写）；
- `toPublicUser` 里两个字段各自保留注释，仍是两个独立字段，没有合并成一个 `claims` 对象——展示层要能分别回退。
