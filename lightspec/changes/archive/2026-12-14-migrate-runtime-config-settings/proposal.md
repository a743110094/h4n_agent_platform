# Change: 运行期配置迁移到系统配置表并统一缓存

## Why

当前只有登录方式与 OIDC 参数在系统配置表里，其余运行策略仍散落在环境变量中：改一次注册开关、作品分享开关、并发上限或 SMTP 账号都要改 `.env` 并重启整个服务。多副本部署下，每个副本还要各自重启，配置漂移只能靠人工对齐。

同时，现有读取方式不统一：一部分配置在启动时被各模块复制成局部常量（例如 `createArtifactStore` 里的 `enabled`、`createMailer` 里的 `enabled`），即使数据库里改了也不会生效。需要一套统一的运行期配置视图与缓存失效机制。

## What Changes

- 将运行期策略类环境变量迁移为系统配置项，覆盖：
  - 认证/注册/登录限流/会话有效期
  - 邮件 SMTP 参数（密码为敏感项）
  - 作品开关、分享与市场、容量上限
  - MCP 开关与容量参数
  - 记忆、项目、智能体、会话标题、上下文压缩、定时任务开关
  - 并发、运行超时、请求体上限、额度时区、用量币种
  - 模型重试、读图模型兜底、`max_tokens` 字段选择
- 引入唯一的 `RuntimeConfig` 读取入口：所有运行期配置从内存快照同步读取，**读取路径不查库**；`process.env` 只在启动时作为默认值来源。
- 缓存策略：
  - 启动时一次性加载完整快照，成功后才开始监听端口。
  - 刷新时先构建并校验下一份完整快照，再原子替换；刷新期间读取方始终看到上一份完整快照，**不会读到 `null` / 半成品**。
  - 刷新失败保留上一份快照并告警，不清空缓存。
  - 每 5 分钟自动全量重拉一次。
  - 数据库写入在同一事务内递增配置版本号；各副本轮询版本号（5 秒）并在变化时主动刷新，写入副本在提交后立即刷新。
- 后台设置页支持主动刷新缓存，并显示每项的来源（数据库 / 环境变量 / 默认值）与当前版本、最后加载时间。
- 对配置项补齐类型、范围、枚举与跨字段校验；敏感项继续加密存储并只回掩码。
- 删除 `applyAuthSettings` 这类“把数据库值写回 config 对象”的临时做法，改为快照驱动。

## Non-Goals

- 不迁移基础设施与启动引导配置：`DATABASE_URL`、`SESSION_SECRET`、`LLM_CONFIG_SECRET`、`NODE_ENV`、`PORT`、`LOG_LEVEL`、`AUTH_MODE`、`LLM_MODE`、`SANDBOX_MODE`、沙盒地址/密钥/槽位/出站策略、`USER_WORKSPACE_ROOT`、`SKILL_DIRS`、`WEB_UI`、`DEV_CONSOLE`、`CRON_CREDENTIAL_MODE`、`SANDBOX_INJECT_ME_TOKEN` 等安全边界或拓扑配置仍由部署环境决定。
- 不把配置表本身当作配置来源的引导：读取配置表之前所需的数据库连接与解密密钥必须来自环境。
- 不实现跨副本的实时推送通道（如 Redis Pub/Sub）；跨副本收敛依靠版本号轮询，上限 5 秒。
- 不改变各功能自身的业务规则，只改变这些规则的取值来源与生效时机。

## Impact

- 受影响规范：`system-settings`
- 受影响代码：
  - `src/settings/*`（schema、缓存、存储、版本号）
  - `src/config.js`（启动默认值与运行期视图绑定）
  - `src/index.js`（启动顺序、后台刷新、停机清理）
  - `src/http/routes/accounts.js`、`src/http/server.js`（配置接口与主动刷新接口）
  - `src/mail/*`、`src/artifacts/*`、`src/mcp/*`、`src/cron/*`、`src/agents/*`、`src/memory/*`、`src/projects/*`、`src/agent/*`、`src/telemetry/*`（改为运行期读取）
  - `web/src/pages/AdminPage.vue`、`web/src/stores/admin.js`、`web/src/lib/api.js`（设置页交互）
  - `prisma/schema.prisma` + 新迁移（配置版本表）
  - `test/*`（缓存、接口、各配置项生效）
  - `README.md` / `README.zh-CN.md` / `.env.example`（说明哪些仍必须留在环境变量）
