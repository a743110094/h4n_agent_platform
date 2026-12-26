## 方案

Keycloak 侧一次性配置：开启 token-exchange 特性，建一个共享 audience client（如 `mcp-connectors`），
允许平台 client 以用户令牌换取该 audience 的令牌。之后接入新连接器只需在平台登记 URL，
不再改 Keycloak。

服务端数据流：

1. OIDC 回调：`handleCallback` 在验签后一并返回 `access_token` / `refresh_token` / 过期时间；
   `server.js` 仅在交换开关开启且加密密钥可用时，把令牌按 username 加密存入 `oidc-tokens`
   集合（`secret-box`，`LLM_CONFIG_SECRET`）；缺密钥时 fail closed，不写明文。
2. 连接器令牌 broker（`src/mcp/token-exchange.js`）：
   - 读用户令牌；access_token 过期则用 refresh_token 走 refresh 授权，更新存储；
   - 用 `genericGrantRequest`（`openid-client` 原生支持 `urn:ietf:params:oauth:grant-type:token-exchange`）
     向 Keycloak 换目标 audience 令牌，携带 `subject_token`、`subject_token_type`、
     `requested_token_type`、`audience`、可选 `scope`；
   - 交换结果只放进程内缓存（含过期时间，提前 30s 视为过期），不落库、不出进程；
   - 同一用户的并发未命中走 single-flight；refresh `invalid_grant` 时先重读存储
     兼容其他副本已轮换的新 refresh token，否则清理该用户记录并回落；
   - `invalidate(username)` 清缓存，下次请求重新换；`clearUserTokens(username)`
     在账号禁用等终态清理加密记录。
3. MCP 运行时（`src/agent/mcp.js`）：`createTransport` 的 fetch 包装在每次请求前注入
   `Authorization: Bearer <交换令牌>`：
   - 连接器已配置静态 `Authorization` 或 `x-api-key` 时不注入、不覆盖；
   - 交换未开启、用户无令牌或交换报错时不注入，沿用现有 `authProvider`，行为与改动前一致；
   - 带交换令牌的请求收到 401 时失效缓存、重新换取并重试一次（请求体为流时不重试，避免二次消费）。

开关与配置（`mcp.token_exchange.*`）：

- `enabled`：默认 `false`；关闭时运行时完全不读用户令牌。
- `audience`：交换目标 audience（Keycloak 里共享的 connector client id）；开启时必填。
- `scope`：可选，进一步收窄换取令牌的 scope。

安全：

- IdP/连接器令牌只存在服务端加密存储和进程内存；接口、SSE、日志、前端一律不出现令牌。
- 加密密钥未配置时交换功能整体禁用（`enabled=false`），绝不退化成 `plain:` 明文落库。
- 换取令牌短 TTL 且限定 audience，过期即重换；401 即视为失效。
- 存储按 username 分区，不同用户之间互不可见（沿用 `storage.mapFor` 隔离）。
- 共享 audience 只适用于同一信任域内的连接器；需要更强隔离时给高风险连接器单独拆 audience/client。
- 可用 `mcp.token_exchange.servers` 做连接器级 opt-in；空=禁用，`*`=全部，具体 code=仅该连接器。
- 建议配置 `MCP_TOKEN_SECRET` 作为专用加密密钥；未配置时回落 `LLM_CONFIG_SECRET` 并告警。
- IdP 临时故障进入 30s 负缓存，避免每个 MCP 请求重复等待超时；配置热切换清空进程内缓存。
- 令牌记录带 keyId；密钥轮换后旧记录隔离保留并告警，专用密钥来源可在诊断中区分。
- 落库更新/删除走 payload CAS；config epoch 与用户 generation 保证配置切换、禁用、登出后在途 refresh 不写回。
- 服务端提供 `POST /v1/auth/logout` 清理 IdP 令牌，broker 每 6h 只清理确认已过期的记录；无法确认过期或无法撤销的记录隔离保留。
- 内部清理只删除“确认已过期”或“已成功撤销”的记录；keyId 不匹配/解密失败/无法确认过期一律隔离保留并告警。
- 真实 Postgres 双连接 CAS 回归由 `MCP_PG_INTEGRATION=1` 开启，使用独立容器，不读取外部数据库地址。
- 跨副本 refresh/callback/logout 通过 `pg_advisory_xact_lock(username+issuer+client)` 串行化；CI 的“服务端测试”job 会实际运行该 PostgreSQL 用例。
- 登出/禁用先走 RFC 7009 revocation 撤销 refresh token，成功后才删除本地记录并推进 generation；失败保留记录并向调用方返回 502。
- 系统设置热更新与启动共用同一套 token exchange 交叉校验。
- 401 自动重试只允许 initialize/ping/list 这类只读 JSON-RPC 方法；二次 401 会再次失效缓存。
- advisory lock 内的 token store 读写全部走同一事务连接（tx），避免持锁事务再向共享 pool 借第二条连接。
- IdP 无 revocation endpoint 时默认保留本地记录并让登出返回 502；`MCP_TOKEN_ALLOW_LOCAL_LOGOUT=1` 才允许 local-only 登出。

## 部署与产品约束

- **每用户单 token**：`oidc-tokens` 以 username 为 key；同一用户多设备共享一份自动授权凭证，后登录覆盖先登录，logout/禁用会影响该用户所有自动授权。若要求多设备互不影响，需改为 username+session/browser 分区。
- **logout 语义**：清理服务端 IdP 令牌并尽力 RFC 7009 撤销 refresh token，前端清本地 JWT；平台签发的 Bearer JWT 不主动吊销，依赖其 TTL。若产品要求 logout 后旧 JWT 立即失效，需要增加 tokenVersion/session 撤销。
- **共享 audience**：只允许同一信任域的连接器共用；存在高/低信任混合时必须拆独立 audience/client。
- **local-only 开关**：`MCP_TOKEN_ALLOW_LOCAL_LOGOUT` 只覆盖“IdP 无 revocation endpoint”这一种失败；OIDC 配置缺失或 issuer/client 切换导致无法撤销时仍 fail closed 并保留记录。
- **解密失败**：logout/禁用读到无法解密的记录时保留记录并返回 502，不执行无条件删除（无法确认远端已撤销）。
- **密钥轮换/损坏记录**：普通读取与 prune 遇到无法解密或 keyId 不匹配的记录时隔离保留并告警，不静默删除；需要恢复旧密钥或人工撤销。
- keyId 复检同样覆盖 logout 与 clearUserTokens：可解密但 keyId 不匹配时拒绝删除并要求人工处理。
- “确认过期”使用严格 `expiresAt <= now`；30s skew 只用于提前停用/刷新判断，绝不用于跳过撤销删除。
- **跨副本缓存延迟**：logout/禁用/新登录只清当前副本的 connector 内存缓存；其他副本最多继续使用已换取的短时 token 到其 TTL 到期，需在运维文档中知悉。

回落：

- Keycloak 未开 token-exchange、用户登录时未拿到 refresh_token（如未配 `offline_access`，会话过期后）、
  或交换被拒：broker 抛错/返回空，运行时保持原有 401 challenge → `/connectors` 手动授权路径。
