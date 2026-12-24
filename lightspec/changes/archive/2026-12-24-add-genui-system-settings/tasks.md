## 1. 配置项与默认值
- [ ] 1.1 `src/settings/store.js`：`SCHEMA` 新增 `genui.enabled`（`features`，bool，默认 `false`，无 `env`）与 `genui.allow_users`（`features`，list，默认 `''`，项级 pattern `^[A-Za-z0-9._-]{1,64}$`，说明空＝不限用户）。
- [ ] 1.2 `configPathFor` 支持 `genui.` 前缀驼峰映射（`genui.enabled` → `genui.enabled`、`genui.allow_users` → `genui.allowUsers`）。
- [ ] 1.3 `src/config.js`：`genui` 不再读 `GENUI_ENABLED` / `GENUI_ALLOW_USERS`；保留 `{ enabled: false, allowUsers: [] }` 默认；`validate()` 里非法 username 的报错文案指向系统设置项 `genui.allow_users`。

## 2. 设置界面与文档
- [ ] 2.1 `web/src/modules/admin/SettingsPanel.vue`：`MODULE_META.features` 描述补 GenUI；`SETTING_LABELS` 增加两项中文名；`SECTION_RULES.features` 增加「GenUI 表单」分组（`/^genui\./`）。
- [ ] 2.2 `.env.example` 删除 `GENUI_ENABLED` / `GENUI_ALLOW_USERS`，改为注释说明这两个开关在系统设置中配置（`genui.enabled` / `genui.allow_users`）。
- [ ] 2.3 `docs/genui/tech-contract.md` §7 改写为系统设置开关/灰度/回滚说明，去掉环境变量说法与重启要求。
- [ ] 2.4 `src/genui/flag.js`、`src/tools/index.js` 等处的 `GENUI_ENABLED` / `GENUI_ALLOW_USERS` 注释同步改指设置项。

## 3. 验证
- [ ] 3.1 新增或补充测试：运行期配置快照按 `genui.enabled` / `genui.allow_users` 生效；`genuiEnabledFor` 对开关、白名单、空名单、非法用户名的行为正确；保存后即时生效且无需重启。
- [ ] 3.2 运行 `node --test test/genui.test.js test/genui-scenarios.test.js test/auth-settings.test.js`。
- [ ] 3.3 运行 `npm --prefix web run build`，并在系统设置「功能模块」确认两项可读写。
- [ ] 3.4 运行 `lightspec validate add-genui-system-settings --strict --no-interactive`。
