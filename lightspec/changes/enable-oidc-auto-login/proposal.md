# Change: 受保护页面自动发起 OIDC 登录

## Why
前端首次未登录或会话失效时会在业务页弹出登录框。已开启 OIDC 的用户仍需手动选择 SSO，回调落到首页后还需重新定位原页面。

## What Changes
- 普通受保护页面首次未登录或收到有效 401 时，优先自动发起现有 OIDC；未开启 OIDC 时转到 `/login`。
- 仅在 `/login` 按开关提供密码表单，保留已启用的手动 SSO 入口。登录成功返回原站内地址，回调失败停在登录页提示错误。

## Non-Goals
- 后端仅在 `src/http/server.js` 的 `APP_PATHS` 放行精确路径 `/login` 返回应用页面，不改鉴权、身份提供方、登录开关或令牌协议。
- 公开页和开发免登录行为不变。嵌入页保留网关鉴权，401 只提示登录失效，不弹密码框、不自动跳转。

## Impact
- Affected specs: `auth-oidc`
- Affected code: `web/src/stores/app.js`、`web/src/lib/api.js`、登录界面和前端路由、`web/test/login.test.js`。
