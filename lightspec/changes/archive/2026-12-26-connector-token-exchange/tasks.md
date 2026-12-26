## 1. 令牌留存与交换
- [x] 1.1 `src/identity/oidc.js` 的 `handleCallback` 返回令牌包（accessToken/refreshToken/expiresAt），并导出对接 `openid-client` 的 refresh/token-exchange 调用。
- [x] 1.2 新增 `src/mcp/token-exchange.js`：按用户读取 OIDC 令牌、refresh 续期、RFC 8693 交换、内存缓存与 `invalidate`。
- [x] 1.3 `src/http/server.js` OIDC 回调成功后加密保存用户令牌；保存失败不阻断登录。
- [x] 1.4 `src/config.js` 与 `src/settings/store.js` 增加 `mcp.token_exchange.enabled/audience/scope` 与校验，`.env.example` 补样例。

## 2. 运行时注入
- [x] 2.1 `src/agent/mcp.js` 的 fetch 包装在无静态凭据时注入交换令牌，401 失效重试一次；交换不可用/失败保持现有 MCP OAuth 行为。
- [x] 2.2 `src/index.js` 创建并挂载令牌 broker，`run-service.js` / `run-turn.js` 透传到 `buildMcpExtensions`。

## 3. 验证
- [x] 3.1 新增 `test/mcp-token-exchange.test.js`：交换请求参数、缓存、过期 refresh、失效重换、无令牌回落。
- [x] 3.2 扩展 `test/oidc-provider.test.js`（回调返回令牌）与 `test/mcp-runtime.test.js`（注入/不覆盖静态凭据/交换失败回落）。
- [x] 3.3 运行相关 `node --test`、`npm run lint` 与 `lightspec validate connector-token-exchange --strict`。

## 4. 评审修复（PR #75）
- [x] 4.1 无 `LLM_CONFIG_SECRET` 时 fail closed：不保存 IdP 令牌、不启用交换，禁止 `plain:` 明文落库。
- [x] 4.2 交换开关默认关闭时不收集 IdP 令牌；`saveUserTokens` 仅在开关、OIDC、密钥全部就绪时写入。
- [x] 4.3 同一用户并发未命中 single-flight；refresh `invalid_grant` 重读轮换后的记录，终态则清理存储并回落。
- [x] 4.4 缓存键加入 issuer/client；配置校验要求 OIDC 开启及 issuer/client 就绪，并校验 audience/scope 格式。
- [x] 4.5 IdP discovery/token 请求 10s 超时；账号禁用时清理该用户 IdP 令牌。
- [x] 4.6 合并最新 develop 并解决 `auth-oidc` 规格冲突，重跑 `lightspec validate --all --strict`。
- [x] 4.7 IdP 临时失败负缓存（30s），避免每个 MCP 请求都等满超时。
- [x] 4.8 配置热切换清空进程内缓存；连接器级 `mcp.token_exchange.servers` opt-in allowlist。
- [x] 4.9 新增可选 `MCP_TOKEN_SECRET` 专用密钥（未配置时回落 `LLM_CONFIG_SECRET` 并告警）。
- [x] 4.10 refresh 结果保存前重读存储，发现他副本已轮换则采用新值，避免覆盖。
- [x] 4.11 `tools/call` 与流式请求体收到 401 不自动重试，保留原始 401 交给上层 OAuth challenge。
- [x] 4.12 令牌记录更新/清理改为 JSONB payload CAS；in-flight refresh 用 config epoch + user generation 丢弃旧结果。
- [x] 4.13 新增服务端 `POST /v1/auth/logout` 清理 IdP 令牌，前端登出调用；broker 每 6h 只清理确认已过期的记录，无法确认过期则隔离保留。
- [x] 4.14 记录增加 keyId；密钥变化时旧记录隔离保留并告警，`diagnostics()` 暴露非敏感密钥来源与缓存状态。
- [x] 4.15 allowlist 语义收紧为空=禁用、`*`=全部；`MCP_TOKEN_EXCHANGE_ENABLED` 非法值启动即报错。
- [x] 4.16 解密失败/keyId 不匹配/无法确认过期的记录隔离保留；仅确认过期或已撤销的记录条件删除，避免误删并发新令牌。
- [x] 4.17 服务端登出清理失败返回 502；前端登出等待结果，失败时显示提示而不是静默清本地会话。
- [x] 4.18 broker 启动即执行一次 prune；401 重试网络异常/二次失败保留原始 401。
- [x] 4.19 新增真实 Postgres 双连接 CAS 回归（`MCP_PG_INTEGRATION=1` 时运行，默认跳过）。
- [x] 4.20 跨副本 refresh/callback/logout 使用 PostgreSQL advisory lock 串行化；集成测试本地实测通过并纳入 CI。
- [x] 4.21 登出/禁用先调用 Keycloak revocation 撤销 refresh token，再删除本地记录；失败保留记录并返回 502。
- [x] 4.22 前端登出失败把错误交给登录页错误态（不再被 showLogin 清掉的 banner）。
- [x] 4.23 令牌交换交叉校验移出 deploymentOnly 分支，系统设置热更新同样拦截非法配置。
- [x] 4.24 401 重试白名单仅限只读 JSON-RPC 方法；二次 401/网络错误保留原始 401 并再次失效缓存。
- [x] 4.25 保存 refreshExpiresAt；prune 处理缺失 updatedAt、记录失败并带启动抖动。
- [x] 4.26 advisory lock 内所有 token store 读写改走事务连接 tx；新增共享 Prisma pool 10/20 用户并发回归并本地实测通过。
- [x] 4.27 IdP 无 revocation endpoint 时默认 fail closed（保留记录 + 502）；`MCP_TOKEN_ALLOW_LOCAL_LOGOUT=1` 才允许 local-only。
- [x] 4.28 账号禁用 revocation 失败映射为上游 502，而不是 400。
- [x] 4.29 refresh 轮换写回 refreshExpiresAt，并在 accessToken 入口按真实 refresh TTL 提前失效。
- [x] 4.30 401 重试成功后才丢弃原始 401 body；二次失败保留完整原始响应。
- [x] 4.31 callback 保存新 IdP token 后清空该用户 connector cache，并补回归测试。
- [x] 4.32 refresh 过期但 access 仍有效时先使用 access；access 过期后再清理，含 30s skew。
- [x] 4.33 补 revocation endpoint 成功、缺 endpoint fail closed、refreshExpiresAt 写回测试。
- [x] 4.34 补 web logout 失败/成功测试；在 design 中明确每用户单 token、local-only logout、共享 audience 部署约束。
- [x] 4.35 logout/禁用遇到无法解密的记录时保留记录并抛错（不再删除后假成功）。
- [x] 4.36 401 强刷不再被“access 仍有效”短路；refresh 已过期时清理并回落。
- [x] 4.37 refresh 200 缺 access_token 进入负缓存；补 revocation 500 保留记录、local-only 成功删除测试。
- [x] 4.38 补 401 二次 500/网络错误时原始 401 body 可读测试。
- [x] 4.39 普通读取/prune 遇到解密失败或 keyId 不匹配时隔离保留并告警，不静默删除。
- [x] 4.40 补 force refresh 成功路径测试（access 有效、refresh 有效、exchange 首次 invalid_grant）。
- [x] 4.41 补负缓存后重新登录保存新 token 立即可用测试。
- [x] 4.42 `.env.example` 与 design 同步每用户单 token、JWT TTL、共享 audience 信任域和跨副本缓存延迟约束。
- [x] 4.43 issuer/client 不匹配、长期未更新但无法确认过期的记录改为隔离保留并告警；prune 只删除 access+refresh 都确认过期的记录。
- [x] 4.44 补 issuer 切换保留、prune 保留/删除、generation/epoch 清负缓存测试。
- [x] 4.45 修正 design 中“密钥轮换清理/prune 一律删除”的旧文案，与新 quarantine 语义一致。
- [x] 4.46 clearUserTokens/prune 对可解密但 keyId 不匹配的记录复检并隔离保留。
- [x] 4.47 补 access-only 已过期删除、未过期 502 保留、local-only 删除测试。
- [x] 4.48 补 prune issuer/client 不匹配隔离保留测试；修正任务历史旧文案。
- [x] 4.49 confirmedExpired 改为严格过期；补 near-expiry 保留与真正过期删除测试。
- [x] 4.50 补真实 broker + HTTP `/v1/auth/logout` 的 502 保留记录 / 200 删除记录端到端测试。
- [x] 4.51 补 quarantine/prune 告警脱敏断言（不含 token、密文或 sealed payload）。
