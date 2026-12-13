## Why
假模型现在只能靠环境变量 `LLM_MODE=faux` 选，改一次要改 env + 重启进程。本地联调、演示、排查"模型到底会不会调这些工具"时想要临时切成假模型再切回来，用 env 做不到，只能停机。

## What Changes
- `LLM_MODE` 只保留真模型来源：`platform | db | direct`。`faux` 从枚举、校验、启动分支里移除。
- 新增系统配置项 `llm.faux.enabled`（模块 `llm`，bool，默认 `false`）：管理员在「系统设置」页一键开关，**改完即时生效，不用重启**。
- broker 增加一层运行期路由：每次取凭据时按当前开关决定走假模型还是走 `LLM_MODE` 指定的真模型来源；假模型 provider 首次用到时注册。
- 「生效模式」统一由一个函数给出（`faux` / `platform` / `db` / `direct`），healthz、管理台健康面板、模型页 `effective`、自动标题跳过、定时任务凭据判断都改读它。
- 生产环境拒绝开启：启动校验与后台写入两处都拦。
- 文档、`docker-compose.yml` 默认值、`.env.example`、测试 fixture 跟着改。

## Impact
- 代码：`src/config.js`、`src/settings/store.js`、`src/credentials/broker.js`、`src/index.js`、`src/http/server.js`、`src/http/routes/accounts.js`、`src/agent/run-service.js`、`web/src/lib/debug-bundle.js`。
- 数据：`system_settings` 表新增一行（无需迁移，缺行回落默认值，管理台首次打开即可见）。
- 契约变化：`LLM_MODE=faux` 不再是合法值 —— 还在用它启动的部署会**启动失败并明确报错**，需改为在管理台打开假模型开关。
- 无新增依赖、无新增 HTTP 接口、无 Prisma schema 变更。
