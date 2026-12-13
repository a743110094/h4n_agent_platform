- [x] `src/config.js`：`llm.mode` 枚举去掉 `faux`（默认仍是 `platform`）；新增运行期字段 `llm.faux=false`；校验报错文案改为三个值；生产环境检查改为"`llm.faux` 为真即拒绝启动"。
- [x] `src/settings/store.js`：SCHEMA 增加 `{ module: 'llm', code: 'llm.faux.enabled', type: 'bool', default: 'false' }`；新增导出 `applyLlmSettings(config, settings)`，把开关写进 `config.llm.faux`。
- [x] `src/credentials/broker.js`：新增 `createLazyFauxBroker()`（首次调用时注册 faux provider 并缓存 broker，回复文案去掉 `LLM_MODE=faux` 字样）与 `createSwitchableBroker({ config, real, faux })`（每次 `getLlmAccess` 现读开关，`invalidate` 只转发给真模型 broker）。
- [x] `src/index.js`：去掉 faux 启动分支；按 `platform|db|direct` 建真模型 broker，外面套 switchable；启动时 `applyLlmSettings` 后再 `validate`。
- [x] 生效模式：新增 `llmEffectiveMode(config)`（`config.llm.faux ? 'faux' : config.llm.mode`），healthz、`snapshot()` 健康面板、管理台模型页 `effective/llmMode`、`run-service` 自动标题跳过一并改读。
- [x] `src/http/routes/accounts.js`：写入系统配置时，生产环境拒绝把 `llm.faux.enabled` 设为真（400，不落库）；写入成功后调用 `applyLlmSettings`。
- [x] `web/src/lib/debug-bundle.js`：假模型疑点文案改为"管理台开启了假模型"，其余判定逻辑不变。
- [x] 文档与部署：`.env.example`、`README.md`、`README.zh-CN.md`、`docker-compose.yml`（默认 `LLM_MODE` 从 `faux` 改为 `db`）里四处模式的描述改成"三种模式 + 假模型开关"。
- [x] 测试：把用 `LLM_MODE=faux` 的 fixture 改成 `db`；新增一条断言"开关打开 → `getLlmAccess` 返回假模型 / 关闭 → 回到真模型"，以及生产环境拒绝开启。

验证边界：只用单元测试和 `node --test` 覆盖切换逻辑；不连真 llminfo、不做多副本联调（跨副本靠重启/下次写入收敛，与既有系统配置一致）。
