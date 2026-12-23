## Context
`stores/app.js` 会根据缓存提前显示登录框，`lib/api.js` 的普通请求和 SSE 共用 401 处理。后端回调固定返回 `/?oidc_code=…` 或 `/?oidc_error=…`，不携带业务地址。

## Decisions
- `APP_PATHS` 增加 `^/login$`，`parsePath` 识别登录页，`syncUrl` 不覆盖它。独立渲染登录组件，读取 `/healthz`，无会话不启动业务请求；已确认登录则回首页。删除 `initRoute` 根据缓存弹框的逻辑。
- 不依赖 401 的 `authMode` 或 `sso_retry`。自动跳转前设置标签页级 `sessionStorage` 标记，会话校验通过才清除。失败保留目标供手动重试，手动 SSO 不用 `/login` 覆盖目标。
- 在现有启动流程中先区分公开页和嵌入模式。普通页面先处理回调，再根据 `loginMethods(state.health)` 分流；缓存不决定密码表单是否显示。`/login` 复用 `LoginOverlay`，不触发自动 SSO。
- 嵌入页网关鉴权失效时提示登录失效，不设置 `state.needLogin`，不跳转。
- 首次未登录和有效 401 使用同一决策，复用 `/v1/auth/oidc/login`。沿用当前身份比对、并发跳转保护和登录、兑换请求豁免。兑换后立即再次收到 401 视为登录失败，直到会话确认成功才解除重试保护。
- 跳转前在当前标签页的 `sessionStorage` 保存路径、查询和片段，不把业务参数交给 IdP。成功后一次性取出，用浏览器 URL 解析校验同源，仅接受单斜杠开头的站内路径，排除登录页和回调参数；缺失或无效时回首页。在业务路由初始化前替换地址。
- 复用 `takeOidcCallback` 清理回调参数。错误优先于兑换，失败时保留原目标供手动重试，不用回调首页覆盖它。

## Risks / Trade-offs
标签页存储不可用时仍可登录，但无法恢复原地址，回首页。无需更改后端回调协议。
