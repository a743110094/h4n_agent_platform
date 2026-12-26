# auth-oidc Specification

## Purpose
TBD - created by archiving change add-oidc-sso-login. Update Purpose after archive.
## Requirements
### Requirement: 独立登录方式开关
系统 SHALL 提供两个独立的布尔型开关「是否开启密码登录」「是否开启 OIDC 登录」，二者存于系统配置表、可在后台修改、可同时开启；至少开启一种登录方式，否则启动校验失败并拒绝启动。

#### Scenario: 两者都开
- **WHEN** 密码登录与 OIDC 登录均开启
- **THEN** 登录页同时呈现密码表单与「SSO 登录」入口，两种方式都可用。

#### Scenario: 只开 OIDC
- **WHEN** 仅开启 OIDC 登录
- **THEN** 登录页不渲染密码表单，只显示「SSO 登录」入口；直接调用密码登录接口返回 404/不可用；平台受保护接口接受经 OIDC exchange 签发的内部 JWT。

#### Scenario: 只开密码
- **WHEN** 仅开启密码登录
- **THEN** 登录页不显示 SSO 入口；OIDC 登录端点返回 404。

#### Scenario: 全部关闭
- **WHEN** 管理员尝试关闭唯一启用的登录方式
- **THEN** 更新被拒绝且原配置保持不变；启动校验也拒绝两种都关闭的配置。

#### Scenario: OIDC 回调成功
- **WHEN** 前端地址带有效一次性 `oidc_code`
- **THEN** 前端用 exchange 接口兑换内部 JWT、存入既有登录态并继续启动，随后移除 code 参数。

### Requirement: OIDC 授权跳转
系统 SHALL 提供发起 OIDC 登录的端点，生成带防伪参数的授权地址并重定向到 IdP。授权请求必须包含 state、nonce 与 PKCE(code_challenge)，参数取自系统配置（issuer、client_id、redirect_uri、scopes）。

#### Scenario: 发起登录
- WHEN 用户点击「SSO 登录」或访问登录发起端点且 OIDC 已开启
- THEN 服务端 302 跳转到 IdP 的 authorize 地址，state/nonce 写入受保护的会话态（如签名 Cookie），code_challenge 使用 S256。

#### Scenario: OIDC 未开启
- WHEN OIDC 开关关闭时访问登录发起端点
- THEN 返回 404，不暴露 OIDC 配置。

### Requirement: OIDC 回调校验与建会话
系统 SHALL 在回调端点校验 state 与 nonce、用授权码换取令牌、验证 id_token 的签名与 iss/aud/exp，验证通过后签发与密码登录同一套内部会话令牌（JWT），并把浏览器重定向回前端应用。

#### Scenario: 校验通过
- WHEN 回调携带合法 code 与匹配的 state/nonce，id_token 验签通过
- THEN 建立平台会话（签发内部 JWT 并写入前端可用的登录态），重定向回应用主页；登录后的鉴权与角色逻辑与密码登录完全一致。

#### Scenario: 校验失败
- WHEN state/nonce 不匹配，或 id_token 验签失败、iss/aud/exp 不符，或换取令牌出错
- THEN 拒绝登录，重定向回登录页并带错误提示，不签发任何会话。

### Requirement: OIDC 用户开通策略
系统 SHALL 通过配置项控制「IdP 认证通过但平台无此账号」时的行为：`auto`（自动创建普通用户）或 `reject`（拒绝并返回 403）。

#### Scenario: 自动开通
- WHEN 开通策略为 auto 且平台无匹配账号
- THEN 按 id_token 的稳定标识（sub）与邮箱自动创建普通用户（包括首个 OIDC 用户），随后正常签发会话。

#### Scenario: 拒绝未开通
- WHEN 开通策略为 reject 且平台无匹配账号
- THEN 返回 403 提示"账号未开通，请联系管理员"，不创建账号、不签发会话。

#### Scenario: 身份匹配
- WHEN 已存在按 sub 或邮箱匹配的账号
- THEN 复用该账号登录，不重复创建；账号被禁用时拒绝登录。

### Requirement: 角色由平台管理
系统 SHALL 仅用 OIDC 认定身份，不采纳 IdP claims 中的角色映射；账号角色（admin/user）由平台管理台维护。

#### Scenario: IdP 携带角色 claim
- WHEN id_token 中含 groups/roles 等 claim
- THEN 平台的账号角色不因此改变，仍取平台库中该账号的角色。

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

### Requirement: OIDC 登录令牌留存供连接器交换
系统 SHALL 仅在连接器令牌自动交换开启、OIDC 登录验签通过且令牌加密密钥可用时，把该用户的 IdP 令牌按用户隔离加密留存，仅用于服务端换取连接器令牌；令牌 MUST NOT 下发浏览器或写入日志，MUST NOT 以明文形式落库。

#### Scenario: 回调成功保存令牌
- **WHEN** 连接器令牌交换已开启、OIDC 回调验签通过，且 IdP 返回 `access_token` / `refresh_token`
- **THEN** 服务端按 username 用可用密钥加密存储令牌与过期时间，登录流程照常签发内部 JWT 并重定向

#### Scenario: 交换未开启
- **WHEN** 连接器令牌自动交换关闭
- **THEN** 登录不保存任何 IdP 令牌，行为与改动前一致

#### Scenario: 加密密钥不可用
- **WHEN** 未配置令牌加密密钥（`LLM_CONFIG_SECRET` 为空）
- **THEN** 跳过令牌留存并记录不含令牌内容的告警，不写入明文，登录照常成功

#### Scenario: IdP 未返回 refresh_token
- **WHEN** IdP 只返回 access_token（未配 `offline_access` 等）
- **THEN** 登录照常成功；令牌过期后连接器交换不可用，回落到现有手动授权流程

#### Scenario: 令牌保存失败
- **WHEN** 令牌存储写入失败
- **THEN** 登录仍成功，仅记录不含令牌内容的告警，不阻断用户进入应用

#### Scenario: 令牌不出服务端
- **WHEN** 前端或任何 HTTP 响应读取登录态、健康检查、模型清单等接口
- **THEN** 响应中不包含 IdP 或连接器令牌
