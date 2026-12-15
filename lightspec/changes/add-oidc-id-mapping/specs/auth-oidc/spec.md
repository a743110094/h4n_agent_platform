## ADDED Requirements

### Requirement: OIDC 外部用户 ID 映射
系统 SHALL 提供配置项 `auth.oidc.id_claim`（默认 `sub`，留空表示不映射），并在 OIDC 登录成功后把该 claim 的值写入账号记录中**独立的** `oidcId` 字段；该字段不得由 `username`、`email` 或绑定信息代替，不参与身份匹配、唯一性与鉴权。

#### Scenario: 默认映射 sub
- **WHEN** 未改动 `id_claim` 配置，用户通过 OIDC 登录成功
- **THEN** 账号记录的 `oidcId` 等于 id_token 的 `sub`。

#### Scenario: 配置成其它 claim
- **WHEN** `id_claim` 配为 `email`、`employee_no` 等其它 claim 且 id_token 含该 claim
- **THEN** `oidcId` 取该 claim 的值，按 trim + 去控制字符 + 截断 128 处理，不做 ASCII 清洗。

#### Scenario: claim 缺失不覆盖
- **WHEN** 账号已有 `oidcId`，本次 id_token 不含该 claim、值为空或非字符串
- **THEN** 记录中的 `oidcId` 保持原值，登录照常成功。

#### Scenario: 未配置该项
- **WHEN** `id_claim` 为空串（显式关闭）
- **THEN** 登录不写入也不修改 `oidcId`，登录行为与引入该配置前一致。

#### Scenario: 不影响身份判定
- **WHEN** 两个账号的 `oidcId` 相同，或某账号的 `oidcId` 被 IdP 修改
- **THEN** 身份绑定仍按 `(issuer, sub)` 判定，账号匹配、唯一性与鉴权均不受影响。

#### Scenario: 对外可见范围
- **WHEN** 管理员查看账号列表，或本人请求 `/v1/auth/me`
- **THEN** 能看到 `oidcId`（只读）；非管理员看不到他人记录。
