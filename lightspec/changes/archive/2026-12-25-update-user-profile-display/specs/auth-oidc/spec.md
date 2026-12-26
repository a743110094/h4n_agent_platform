## ADDED Requirements

### Requirement: OIDC 用户资料 claim 映射
系统 SHALL 复用 `auth.oidc.nickname_claim`，并新增可配置的姓名、手机号和头像 claim，默认分别为 `name`、`phone_number` 和 `picture`；空串 SHALL 表示关闭该字段映射。默认请求 scope SHALL 包含 `profile`、`email` 和 `phone`，以覆盖姓名、头像、邮箱和标准手机号 claim；管理员显式配置时 MAY 覆盖默认值。系统 MUST NOT 在该字段缺失时隐式读取另一个 claim 来冒充配置结果。

#### Scenario: 默认资料 claim
- **WHEN** 管理员未修改新增配置，OIDC id_token 返回标准的姓名、手机号和头像 claim
- **THEN** 授权请求包含 `phone` scope，系统分别使用 `name`、`phone_number` 和 `picture` 更新账号对应资料

#### Scenario: 显式关闭映射
- **WHEN** 管理员把姓名、手机号或头像 claim 配置为空串
- **THEN** 登录不读取、不写入也不修改该资料字段，登录流程不受影响

### Requirement: OIDC 资料同步不阻断登录
OIDC 登录命中新建或已绑定账号时，系统 SHALL 同步配置 claim 返回的非空合法字符串值，并允许有效的新值覆盖已有本地值。claim 缺失、为空、类型错误或不符合资料约束时，系统 SHALL 保留该字段原值并忽略本次同步，登录仍 SHALL 成功。该同步 MUST NOT 修改账号角色、稳定账号标识、OIDC 绑定或邮箱身份匹配状态。

#### Scenario: IdP 更新姓名和头像
- **WHEN** 已绑定账号再次登录，IdP 返回与本地不同的合法姓名、手机号和头像
- **THEN** 三个字段更新为本次 claim 值，后续业务查询使用新的姓名和头像

#### Scenario: claim 缺失不覆盖
- **WHEN** 账号已有姓名、手机号和头像，但本次 id_token 不含这些 claim 或值为空
- **THEN** 三个字段保持原值，用户正常登录

#### Scenario: 非法可选资料不阻断登录
- **WHEN** 手机号格式错误或头像地址不满足安全约束
- **THEN** 系统只忽略该非法字段并保留旧值，不写入未经校验的值，也不因此拒绝身份验证已经成功的登录

#### Scenario: OIDC 不同步邮箱
- **WHEN** 配置的资料 claim 同步成功，但登录没有完成系统既有的邮箱验证/绑定流程
- **THEN** 可选姓名、手机号和头像同步不会改写账号邮箱或其受信任状态
