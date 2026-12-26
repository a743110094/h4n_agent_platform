## ADDED Requirements

### Requirement: OIDC 登录令牌留存供连接器交换
系统 SHALL 在 OIDC 回调验签通过后，把该用户的 IdP 令牌按用户隔离加密留存，仅用于服务端换取连接器令牌；令牌 MUST NOT 下发浏览器或写入日志。

#### Scenario: 回调成功保存令牌
- **WHEN** OIDC 回调验签通过且 IdP 返回 `access_token` / `refresh_token`
- **THEN** 服务端按 username 加密存储令牌与过期时间，登录流程照常签发内部 JWT 并重定向

#### Scenario: IdP 未返回 refresh_token
- **WHEN** IdP 只返回 access_token（未配 `offline_access` 等）
- **THEN** 登录照常成功；令牌过期后连接器交换不可用，回落到现有手动授权流程

#### Scenario: 令牌保存失败
- **WHEN** 令牌存储写入失败
- **THEN** 登录仍成功，仅记录不含令牌内容的告警，不阻断用户进入应用

#### Scenario: 令牌不出服务端
- **WHEN** 前端或任何 HTTP 响应读取登录态、健康检查、模型清单等接口
- **THEN** 响应中不包含 IdP 或连接器令牌
