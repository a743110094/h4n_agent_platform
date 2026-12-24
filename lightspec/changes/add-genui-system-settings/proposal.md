# Change: 把 GenUI 开关与灰度迁入系统设置

## Why
GenUI 当前用 `GENUI_ENABLED` / `GENUI_ALLOW_USERS` 环境变量开启与按用户灰度，改了要重启，且和管理台「系统设置」里已有的几十项运行期配置不是同一套机制。管理员应能在系统设置里直接开关与调整灰度，改完即时生效。

## What Changes
- 新增两项系统配置（模块 `features`，不映射环境变量）：
  - `genui.enabled`：bool，默认 `false`，GenUI 总开关。
  - `genui.allow_users`：list，默认空，username 白名单（空 = 所有登录用户）；每项须匹配 `^[A-Za-z0-9._-]{1,64}$`。
- `src/config.js` 的 `config.genui` 只保留代码默认值 `{ enabled: false, allowUsers: [] }`，不再读取 `GENUI_ENABLED` / `GENUI_ALLOW_USERS`；启动校验继续拒绝非法用户名字符串，报错改指系统设置项。
- 既有 `genuiEnabledFor(config, username)` 判据不变，改由运行期配置快照供值：系统设置保存后即时生效，无需重启。
- 系统设置面板「功能模块」下新增 GenUI 分组与两项中文名称及说明。
- 删除 `.env.example` 的 `GENUI_ENABLED` / `GENUI_ALLOW_USERS` 段落，更新 `docs/genui/tech-contract.md` §7（开关、灰度、回滚均指向系统设置）。

## Non-Goals
- 不改 GenUI 渲染、SSE 协议、字段校验、交互生命周期或前端降级逻辑。
- 不保留环境变量兼容回落。

## Impact
- Affected specs: `system-settings`
- Affected code: `src/settings/store.js`、`src/config.js`、`src/genui/flag.js`（仅注释）、`web/src/modules/admin/SettingsPanel.vue`、`.env.example`、`docs/genui/tech-contract.md`、`test/genui.test.js` 或新增设置联动用例。
