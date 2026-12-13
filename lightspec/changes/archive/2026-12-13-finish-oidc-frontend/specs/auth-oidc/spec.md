## MODIFIED Requirements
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
