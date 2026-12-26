## ADDED Requirements

### Requirement: 连接器令牌自动交换与注入
系统 SHALL 在开启令牌交换且用户存有 IdP 令牌时，为没有静态凭据的 MCP 连接器自动换取目标 audience 的短时令牌并作为 Bearer 注入请求；交换不可用时 MUST 保持现有 MCP OAuth 行为不变。

#### Scenario: 自动注入交换令牌
- **WHEN** 开启 `mcp.token_exchange`，用户已通过 OIDC 登录，连接器未配置静态 `Authorization` 或 `x-api-key`
- **THEN** 该连接器的每次请求携带用 RFC 8693 token exchange 换取的 `Authorization: Bearer` 令牌，用户无需点击授权

#### Scenario: 不覆盖静态凭据
- **WHEN** 连接器配置了静态 `Authorization` 或 `x-api-key` 头
- **THEN** 不进行令牌交换、不覆盖原有请求头

#### Scenario: 连接器级 opt-in
- **WHEN** `mcp.token_exchange.servers` 为空，或 allowlist 不含当前连接器且不是 `*`
- **THEN** 不注入交换令牌，行为与未开启令牌交换一致

#### Scenario: 交换不可用时回落
- **WHEN** 令牌交换关闭、用户没有可用 IdP 令牌或交换请求失败
- **THEN** 不注入令牌、不阻断本轮，沿用现有 MCP OAuth 流程

#### Scenario: 令牌失效自动重试
- **WHEN** 携带交换令牌的请求返回 401 且请求体可重放
- **THEN** 失效该用户的缓存令牌、重新换取后重试一次；仍失败则按原流程处理

#### Scenario: 过期前静默续期
- **WHEN** 用户 access_token 临近过期且存有 refresh_token
- **THEN** 先用 refresh_token 续期再执行交换，用户无感

#### Scenario: 令牌不落日志
- **WHEN** 连接器请求失败或交换失败记录日志
- **THEN** 日志只记录状态与原因，不包含任何令牌内容
