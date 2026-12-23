# 管理台连接器页签 / 前台只读连接器页

- [x] 新建 `web/src/modules/admin/ConnectorsPanel.vue`：承载现有 `ServerManager` 与 `ConnectorGrants`，提供页签内的标题、说明与空状态。
- [x] 管理台接入新页签：`ADMIN_TABS` 增加 `connectors`，`AdminPage.vue` 增加「连接器」页签按钮与面板分支，搜索/刷新按钮在该页签下不生效。
- [x] 路由改造：`parsePath('/admin/mcp')` 改为 `{name:'admin', tab:'connectors'}`，`/admin/connectors` 命中新页签；`pathFor` 输出 `/admin/connectors`。
- [x] 前台 `/connectors` 只读化：移除 `ServerManager`/`ConnectorGrants` 与「管理连接器」开关，管理员也只看到目录；保留目录接口、OAuth「登录连接器」按钮与授权结果提示。
- [x] 侧栏与菜单：`src/menu/store.js` 的「生态连接器」仍指向 `/connectors`；`/v1/menu` 不新增条目。
- [x] 文档：更新 `web/README.md` 路由表、`docs/ARCHITECTURE.md` 管理入口描述。
- [x] 测试：`web/test/connectors.test.js` 更新 `/admin/mcp` 解析断言，补 `/admin/connectors` 与 `/connectors` 断言；跑 `node --test`（web，40 pass）与 `npm run build`（web）。
