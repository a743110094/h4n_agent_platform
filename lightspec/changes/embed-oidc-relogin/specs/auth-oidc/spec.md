## MODIFIED Requirements

### Requirement: 内嵌模式按登录开关处理身份失效
系统 SHALL 在内嵌模式收到未认证结果时读取登录方式配置；OIDC 开启时自动进入现有 OIDC 登录流程，OIDC 未开启时显示「登录已失效，请在宿主应用中重新登录」，不弹出密码登录表单。

#### Scenario: 内嵌模式开启 OIDC
- **WHEN** 内嵌页面启动或请求收到 `401`，且 `features.oidcLogin` 为 `true`
- **THEN** 页面保存当前内嵌地址并跳转 `/v1/auth/oidc/login`

#### Scenario: 内嵌模式关闭 OIDC
- **WHEN** 内嵌页面启动或请求收到 `401`，且 `features.oidcLogin` 不为 `true`
- **THEN** 页面显示「登录已失效，请在宿主应用中重新登录」，不跳转、不发送消息

#### Scenario: 内嵌模式 OIDC 回调成功
- **WHEN** 内嵌页面收到有效 `oidc_code`
- **THEN** 页面兑换内部 JWT，清理回调参数，恢复原内嵌地址并继续启动

#### Scenario: 回跳目标仅限同源路径
- **WHEN** OIDC 登录请求携带 `returnTo`
- **THEN** 服务端仅保留同源路径与查询参数，剥掉 fragment；协议相对、反斜杠开头、含控制字符或非路径开头的目标一律回落 `/`
