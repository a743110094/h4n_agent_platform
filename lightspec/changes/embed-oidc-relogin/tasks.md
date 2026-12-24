## 1. 内嵌登录分流
- [x] 1.1 内嵌启动收到 `401` 时，根据 `health.features.oidcLogin` 自动发起 OIDC；关闭时保留现有提示。
- [x] 1.2 内嵌模式处理 OIDC 回调，完成 exchange 后恢复原内嵌路径与查询参数。
- [x] 1.3 复用并验证标签页级 OIDC 防循环标记。

## 2. 验证
- [x] 2.1 补充并运行 `web/embed.test.js`，覆盖 OIDC 开启、关闭、回调失败及防循环；`test/oidc-provider.test.js` 覆盖 returnTo 同源校验。
- [x] 2.2 运行 `npm --prefix web run build`。
- [x] 2.3 运行 `lightspec validate embed-oidc-relogin --strict`。
