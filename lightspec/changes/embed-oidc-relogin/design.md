## 方案

复用现有 `loginMethods()`、`startOidcLogin()`、`takeOidcCallback()`、`finishLogin()`。当前 `boot()` 对内嵌模式强制跳过 OIDC 回调，且 `requireLogin()` 直接显示提示。改为：

1. 读取 `/healthz` 后判断 OIDC 开关。
2. 内嵌页允许消费 OIDC 回调。
3. 内嵌页鉴权失败且 OIDC 开启时保存当前地址并发起一次 OIDC。
4. OIDC 关闭时维持宿主重新登录提示。

不新增认证协议或状态存储。
