## ADDED Requirements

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
