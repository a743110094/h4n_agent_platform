## Context

`src/settings/store.js` 已经有一套可用的系统配置骨架：`SCHEMA` 定义类型、默认值、敏感项与描述，`system_settings` 表存值，启动时整表读入 `Map`，写入后刷新缓存。它目前只承载 `auth.password.enabled`、`auth.oidc.*`，且由 `applyAuthSettings()` 把值写回 `config` 对象。

其余运行期配置仍来自 `src/config.js` 的环境变量解析，并在各模块创建时被复制成局部常量。典型例子：

- `createArtifactStore`：`const enabled = settings.enabled !== false`、`const limits = {…}`
- `createShareStore`：`const enabled = settings.enabled !== false && settings.sharing !== false`
- `createMailer`：`const enabled = Boolean(...)`，并在 `send` 中闭包捕获 `mail.*`
- `createMcpStore`：`const enabled = config.mcp?.enabled === true`
- `createCronStore` / `createScheduler`：`enabled`、`tickMs`
- `createAgentStore` / `createMemoryStore` / `createProjectStore`：`enabled`

这些值在进程生命周期内不可变，是本次要消除的核心问题。

## Goals / Non-Goals

- Goals:
  - 运行期策略配置统一由系统配置表管理，后台可改、无需重启。
  - 所有读取走同一个内存快照入口，读取路径零数据库查询。
  - 写入立即在本副本生效；其他副本在 5 秒内通过版本号发现并刷新。
  - 缓存 5 分钟全量过期重拉；刷新失败保留旧值；刷新期间无空窗。
  - 设置页可主动刷新缓存并看到来源与版本。
- Non-Goals:
  - 不迁移数据库连接、加密密钥、进程/网络、沙盒拓扑与安全边界开关。
  - 不引入 Redis 或 Postgres `LISTEN/NOTIFY`；版本号轮询足够，且不新增依赖。
  - 不保留“每处自己读 `process.env`”的兼容路径；迁移完成后相关环境变量只作为默认值。

## Decisions

### 1. 单一读取入口：`RuntimeConfig`

新增 `src/settings/runtime-config.js`，对外暴露同步读取方法：

```js
runtime.get('artifacts.enabled')        // 带类型值
runtime.bool('artifacts.enabled')
runtime.int('limits.maxConcurrentRuns')
runtime.string('mail.host')
runtime.list('artifacts.allowedOrigins')
runtime.meta('artifacts.enabled')       // { source: 'db' | 'env' | 'default', updatedAt }
runtime.snapshot()                      // 冻结对象，仅用于诊断/日志
runtime.status()                        // { revision, loadedAt, refreshing, lastError }
await runtime.refresh({ reason })       // 全量重拉，原子替换
```

- 读取方法只访问 `this.current`，不 `await`、不查库。
- 未知 code 直接抛错，避免拼写错误静默回落到 `undefined`。
- 所有已迁移配置项必须通过该入口读取；禁止在业务代码中新增 `process.env.*`。
- `config.js` 仍负责把环境变量解析成“启动默认值”。`RuntimeConfig` 的默认值来自这份结果，数据库行存在时覆盖默认值。

### 2. 快照结构不可变，原子替换

```js
snapshot = Object.freeze({
  revision: 12,
  loadedAt: 1730000000000,
  values: Object.freeze({ 'artifacts.enabled': true, ... }),
  sources: Object.freeze({ 'artifacts.enabled': 'db', ... }),
})
```

刷新流程：

1. 读取 `system_settings_revision.version` 与全部 `system_settings` 行（同一只读事务）。
2. 按 `SCHEMA` 逐项 `coerce`，数据库无行时使用环境变量/默认值。
3. 对整个候选快照执行跨字段校验；任何一项失败则放弃整次刷新。
4. `Object.freeze` 后一次性赋值 `this.current = next`。
5. 触发订阅者（如定时任务调度间隔、缓存状态展示）。

因为读取方只拿到 `this.current`，替换是单次引用赋值；刷新过程中不可能看到 `undefined`、`null` 或一半新一半旧的配置。

### 3. 启动与失败语义

- `createRuntimeConfig()` 后先 `await runtime.loadInitial()`；失败则启动失败（与现有“数据库读不到就拒绝启动”一致）。
- 初始快照成功后才创建 HTTP 服务与调度器，避免端口已监听但配置为空。
- 运行期刷新失败：保留 `this.current`，记录 `lastError` 与失败时间，继续服务；下一次 TTL/版本轮询重试。
- 没有“缓存为空”的合法状态；`current` 在构造完成后必须存在。

### 4. 变更传播：写入立即 + 版本轮询 + 5 分钟 TTL

数据库新增单例表：

```sql
CREATE TABLE system_settings_revision (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version bigint NOT NULL DEFAULT 0
);
INSERT INTO system_settings_revision (id, version) VALUES (1, 0) ON CONFLICT DO NOTHING;
```

- 写配置的事务：`LOCK TABLE system_settings IN SHARE ROW EXCLUSIVE MODE`（沿用现有做法）→ 更新行 → `UPDATE system_settings_revision SET version = version + 1 WHERE id = 1` → 提交。
- 写入副本提交后立即调用 `runtime.refresh({ reason: 'write' })`，并返回最新快照状态。
- 每个副本启动一个后台循环，每 5 秒读取一次 `version`（单行主键查询）；发现大于本地快照版本则刷新。轮询本身不读取配置行。
- 另一个后台定时器每 5 分钟无条件全量重拉，兜底版本号异常或外部直接改表。
- 定时器 `unref()`，停机时清理；刷新使用单飞（single-flight）Promise，避免并发重复加载。

### 5. 环境变量到配置项的映射

数据库行存在即覆盖；不存在时使用环境变量值；环境变量也未设置时使用代码默认值。`resetToDefault` 写入当前环境变量/代码默认值（敏感项写空串表示清除）。

| 模块 | 配置项（code） | 环境变量 |
| --- | --- | --- |
| auth | `auth.allow_register` | `AUTH_ALLOW_REGISTER` |
| auth | `auth.register.require_email` | `REGISTER_REQUIRE_EMAIL` |
| auth | `auth.register.verify_email` | `REGISTER_VERIFY_EMAIL` |
| auth | `auth.register.code_length` | `REGISTER_CODE_LENGTH` |
| auth | `auth.register.code_ttl_minutes` | `REGISTER_CODE_TTL_MINUTES` |
| auth | `auth.register.max_attempts` | `REGISTER_CODE_MAX_ATTEMPTS` |
| auth | `auth.register.resend_interval_seconds` | `REGISTER_CODE_RESEND_SECONDS` |
| auth | `auth.register.email_domains` | `REGISTER_EMAIL_DOMAINS` |
| auth | `auth.password.session_ttl_hours` | `SESSION_TTL_HOURS` |
| auth | `auth.rate_limit.enabled` | `AUTH_RATE_LIMIT` |
| auth | `auth.rate_limit.ip_window_ms` | `AUTH_RATE_LIMIT_IP_WINDOW_MS` |
| auth | `auth.rate_limit.ip_max` | `AUTH_RATE_LIMIT_IP_MAX` |
| auth | `auth.rate_limit.user_window_ms` | `AUTH_RATE_LIMIT_USER_WINDOW_MS` |
| auth | `auth.rate_limit.user_max` | `AUTH_RATE_LIMIT_USER_MAX` |
| auth | `auth.rate_limit.base_block_ms` | `AUTH_RATE_LIMIT_BLOCK_MS` |
| auth | `auth.rate_limit.max_block_ms` | `AUTH_RATE_LIMIT_MAX_BLOCK_MS` |
| mail | `mail.host` | `MAIL_SMTP_HOST` |
| mail | `mail.port` | `MAIL_SMTP_PORT` |
| mail | `mail.secure` | `MAIL_SMTP_SECURE` |
| mail | `mail.user` | `MAIL_SMTP_USER` |
| mail | `mail.pass` | `MAIL_SMTP_PASS`（secret） |
| mail | `mail.from` | `MAIL_FROM` |
| mail | `mail.from_name` | `MAIL_FROM_NAME` |
| mail | `mail.reject_unauthorized` | `MAIL_TLS_REJECT_UNAUTHORIZED` |
| mail | `mail.timeout_ms` | `MAIL_TIMEOUT_MS` |
| artifacts | `artifacts.enabled` | `ARTIFACTS_ENABLED` |
| artifacts | `artifacts.max_bytes` | `ARTIFACT_MAX_BYTES` |
| artifacts | `artifacts.max_files` | `ARTIFACT_MAX_FILES` |
| artifacts | `artifacts.max_versions` | `ARTIFACT_MAX_VERSIONS` |
| artifacts | `artifacts.allowed_origins` | `ARTIFACT_ALLOWED_ORIGINS` |
| artifacts | `artifacts.sharing` | `ARTIFACT_SHARING_ENABLED` |
| artifacts | `artifacts.market` | `ARTIFACT_MARKET_ENABLED` |
| mcp | `mcp.enabled` | `MCP_ENABLED` |
| mcp | `mcp.max_servers` | `MCP_MAX_SERVERS` |
| mcp | `mcp.startup_wait_ms` | `MCP_STARTUP_WAIT_MS` |
| features | `memory.enabled` | `MEMORY_ENABLED` |
| features | `memory.capture` | `MEMORY_CAPTURE` |
| features | `memory.capture_quiet_ms` | `MEMORY_CAPTURE_QUIET_MS` |
| features | `memory.capture_max_turns` | `MEMORY_CAPTURE_MAX_TURNS` |
| features | `projects.enabled` | `PROJECTS_ENABLED` |
| features | `agents.enabled` | `AGENTS_ENABLED` |
| features | `sessions.auto_title` | `SESSION_AUTO_TITLE` |
| features | `llm.compaction.enabled` | `COMPACTION_ENABLED` |
| features | `llm.compaction.reserve_tokens` | `COMPACTION_RESERVE_TOKENS` |
| features | `llm.compaction.keep_recent_tokens` | `COMPACTION_KEEP_RECENT_TOKENS` |
| features | `cron.enabled` | `CRON_ENABLED` |
| features | `cron.tick_ms` | `CRON_TICK_MS` |
| limits | `limits.max_concurrent_runs` | `MAX_CONCURRENT_RUNS` |
| limits | `limits.max_runs_per_user` | `MAX_RUNS_PER_USER` |
| limits | `limits.run_timeout_ms` | `RUN_TIMEOUT_MS` |
| limits | `limits.body_limit_bytes` | `REQUEST_BODY_LIMIT_BYTES` |
| limits | `limits.chat_body_limit_bytes` | `REQUEST_BODY_LIMIT_CHAT_BYTES` |
| limits | `limits.quota_timezone` | `QUOTA_TIMEZONE` |
| limits | `limits.usage_currency` | `USAGE_CURRENCY` |
| llm | `llm.retry.enabled` | `LLM_RETRY_ENABLED` |
| llm | `llm.retry.max_retries` | `LLM_RETRY_MAX` |
| llm | `llm.retry.base_delay_ms` | `LLM_RETRY_BASE_MS` |
| llm | `llm.retry.extra_patterns` | `LLM_RETRY_EXTRA_PATTERNS` |
| llm | `llm.image_capable_models` | `LLM_IMAGE_MODELS` |
| llm | `llm.max_tokens_field` | `LLM_MAX_TOKENS_FIELD` |

`MAIL_TRANSPORT` 保持环境变量：`log` 在生产会把验证码写进日志，不允许在后台运行期切换。`AUTH_MODE`、`LLM_MODE`、`SANDBOX_*` 等同样保持环境变量。

### 6. 配置项类型与校验

扩展 `SCHEMA` 的 `type`：

- `bool`
- `int`（`min` / `max`）
- `string`（可选 `maxLength`、`pattern`）
- `enum`（`values`）
- `list`（逗号分隔；每项 `maxLength`，可选 `maxItems`、`pattern`）
- `secret` 由 `secret: true` 表达，不新增类型

写入与刷新共用同一套归一化/校验函数。跨字段规则：

- `auth.register.verify_email=true` 时，`mail.host`、`mail.from` 必须非空，且 `mail.transport`（环境变量）必须是 `smtp`。
- `auth.password.enabled` 与 `auth.oidc.enabled` 至少一个为真（现有规则）。
- `limits.chat_body_limit_bytes >= limits.body_limit_bytes`。
- `artifacts.allowed_origins` 必须是 `https?://` 绝对地址，不含用户名、密码、查询与片段。
- `limits.quota_timezone` 必须是合法 IANA 时区；非法值拒绝写入。
- `mcp.max_servers` 1–50；`mcp.startup_wait_ms` 0–120000；`limits.*` 为正整数；`llm.retry.max_retries` 0–10。
- `llm.retry.extra_patterns` 每项 1–64 字符，最多 20 项，不允许换行。
- 枚举：`llm.max_tokens_field` 只能是空串、`max_tokens`、`max_completion_tokens`。

### 7. 各模块改为运行期读取

对每个在创建时捕获配置的模块，改为每次操作时读取快照（或暴露 getter）：

- `createArtifactStore`：`enabled`、`maxBytes`、`maxFiles`、`maxVersions` 改为 getter/函数。
- `createShareStore`：`enabled`、`marketEnabled` 改为 getter。
- `createMailer`：`enabled` 改为 getter；`send()` 内实时读取 `mail.*`。
- `createMcpStore`：`enabled` 与 `maxServers` 在每次读写时读取。
- `createCronStore` / `createScheduler`：`enabled` 实时读取；`tickMs` 变化时重建定时器。
- `createAgentStore` / `createMemoryStore` / `createProjectStore`：`enabled` 改为 getter。
- `createRunService` / `runTurn`：每轮开始时读取并发、超时、重试、压缩、MCP、作品上限等值，保证本轮内一致。
- `server.js`：请求体上限、注册开关、登录限流参数实时读取；限流器在参数变化时重建或支持更新。
- `identity`：`session_ttl_hours` 在签发令牌时读取。

对需要副作用的变更（例如 `cron.tick_ms`），`RuntimeConfig` 提供 `subscribe(listener)`；监听器在快照替换后收到 `{ previous, current }`。监听器不得抛错影响其他订阅者。

### 8. 接口

- `GET /v1/admin/settings?module=` → `{ ok, items, meta: { revision, loadedAt, refreshIntervalMs, stale, lastError } }`；每项增加 `source: 'db' | 'env' | 'default'`。
- `POST /v1/admin/settings` → 写入并立即刷新；返回同样的 `items + meta`。
- `POST /v1/admin/settings/refresh` → 强制全量重拉；返回 `{ ok, meta }`。仅管理员。
- 写入仍走现有管理员鉴权与审计。

### 9. 设置页

- 分组展示模块；新增“刷新缓存”按钮，显示最后加载时间与版本。
- 每项显示来源标签（数据库 / 环境变量 / 默认值）。
- `int` 使用数字输入并带 min/max；`list` 使用逗号分隔文本框；`secret` 保持密码输入与掩码占位。
- 保存/恢复默认/刷新后更新整页数据与 meta。

## Risks / Trade-offs

- **跨副本最多 5 秒不一致** → 版本轮询间隔固定 5 秒；对开关类配置可接受。写入副本立即生效。若将来要求实时，可替换为 Postgres `LISTEN/NOTIFY`，读取入口不变。
- **每副本每 5 秒一次单行查询** → 单行主键查询成本极低；不读取配置行。若副本数量很大，可调大轮询间隔。
- **后台误配置导致功能中断** → 所有写入先做完整快照校验；非法组合直接拒绝。高风险开关（分享、市场、MCP）仍保留显式描述与审计。
- **运行期切换 `cron.tick_ms` / 限流参数** → 需要重建定时器/限流器；用订阅者统一处理，避免散落。
- **环境变量作为默认值** → 已有部署无需迁移数据；但数据库行一旦存在就覆盖环境变量，改 `.env` 不再生效，需在界面恢复默认或删除该行。文档与来源标签要写清楚。
- **敏感项加密密钥仍来自 `LLM_CONFIG_SECRET`** → 密钥丢失时敏感项解不开；保持现有“标为解不开并跳过”的行为，不让服务整体失败。

## Migration Plan

1. 新增 `system_settings_revision` 表与单例行；不改动已有 `system_settings` 行。
2. 扩展 `SCHEMA`；新配置项无需数据迁移，缺行时回落到环境变量/默认值。
3. 启动流程改为：加载环境变量 → 校验安全边界 → 加载完整快照 → 创建服务。
4. 逐模块替换读取方式；每替换一组，跑对应测试。
5. 发布后管理台可见全部配置项；已有环境变量值显示为“环境变量”来源。
6. 回滚：旧版本不认识新配置项，但会忽略它们并继续读环境变量；新表不影响旧版本。若新版本已写入数据库值，回滚后这些值不生效，需要恢复环境变量。

## Open Questions

- 无。范围与缓存语义已按需求确定；实现细节在 apply 阶段按任务清单推进。
