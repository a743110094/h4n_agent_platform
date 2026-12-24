# Change: 内嵌模式按登录开关自动发起 OIDC

## Why
内嵌页面收到宿主鉴权 `401` 时，无条件显示「登录已失效，请在宿主应用中重新登录」。当部署开启 OIDC 登录时，内嵌页面应进入现有 OIDC 登录流程，获取宿主身份后返回原内嵌地址。

## What Changes
- 内嵌启动及后续有效 `401` 按 `/healthz` 返回的登录开关分流。
- OIDC 开启时，内嵌页面自动发起 `/v1/auth/oidc/login`，完成回调后恢复原内嵌地址。
- OIDC 未开启时，保留现有「登录已失效，请在宿主应用中重新登录」提示。
- 复用现有 OIDC 防重复跳转标记，避免失败循环跳转。

## Non-Goals
- 不修改 OIDC 服务端协议、身份映射、登录开关或普通页面登录行为。
- 不在内嵌页展示密码登录表单。

## Impact
- Affected specs: `auth-oidc`
- Affected code: `web/src/stores/app.js`、`web/src/lib/api.js`、`src/http/server.js`、`src/identity/oidc.js`、`web/embed.test.js`、`web/test/login.test.js`、`test/oidc-provider.test.js`
