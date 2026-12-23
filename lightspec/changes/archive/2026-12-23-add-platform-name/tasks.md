## 1. 后端
- [x] 1.1 `src/config.js`：`platform.name` 取 `PLATFORM_NAME`（默认 `AgentPod`），邮件发件人名默认值跟随它。
- [x] 1.2 `src/settings/store.js`：SCHEMA 增加 `platform.name`（模块 `platform`），映射到 `platform.name`。
- [x] 1.3 `src/http/server.js`：回 `index.html` 时注入平台名到 `<title>` 与 `<meta name="platform-name">`。

## 2. 前端
- [x] 2.1 `web/index.html`：`<title>` 与新 meta 改用占位符。
- [x] 2.2 `web/src/lib/platform.js`：读 meta 得到平台名。
- [x] 2.3 登录框、侧栏品牌、作品市场顶栏、分享页文案/标题、管理台占位符改用平台名。

## 3. 邮件
- [x] 3.1 验证码邮件品牌与 SMTP 测试邮件标题、正文跟随平台名。

## 4. 验证
- [x] 4.1 相关测试 + 前端构建通过。
