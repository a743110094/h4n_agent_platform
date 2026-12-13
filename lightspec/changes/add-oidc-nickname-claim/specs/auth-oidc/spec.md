## ADDED Requirements

### Requirement: OIDC 昵称映射与独立字段
系统 SHALL 提供配置项 `auth.oidc.nickname_claim`（默认 `nickname`，留空表示不映射），并在 OIDC 登录成功后把该 claim 的值写入账号记录中**独立的** `nickname` 字段；该字段不得由 `username` 或 `email` 代替，未配置或 claim 缺失时保持为空或原值，且不参与鉴权、唯一性与身份匹配。

#### Scenario: 昵称映射命中
- **WHEN** 配置 `nickname_claim` 且 id_token 含该 claim 的非空字符串值，用户通过 OIDC 登录
- **THEN** 该账号记录（新建或已存在）的 `nickname` 更新为 claim 值，仅保留 trim、去控制字符、截断 64 的处理，中文不被清洗。

#### Scenario: IdP 改名后同步
- **WHEN** 账号已有 `nickname`，再次登录时 claim 返回不同的值
- **THEN** 记录中的 `nickname` 更新为新值。

#### Scenario: claim 缺失不覆盖
- **WHEN** 账号已有 `nickname`，但本次 id_token 不含该 claim、值为空或非字符串
- **THEN** 记录中的 `nickname` 保持原值不变，登录照常成功。

#### Scenario: 未配置该项
- **WHEN** `nickname_claim` 为空串（显式关闭）
- **THEN** 登录不写入也不修改 `nickname`，行为与引入该配置前一致，登录不受影响。

#### Scenario: 非 OIDC 账号
- **WHEN** 账号由管理员创建、自助注册或 `CONSOLE_USERS` 播种，经密码登录
- **THEN** 其 `nickname` 为空串；界面在只呈现一个名字的位置回退显示 `username`，在数据表里留空显示为 `—`，且回退只发生在展示层，不写库。

#### Scenario: 昵称不改身份
- **WHEN** 某账号的 `nickname` 与另一账号相同，或昵称被 IdP 修改
- **THEN** 用户名唯一性、账号匹配、角色与审计记录中的 actor 均不受影响。
