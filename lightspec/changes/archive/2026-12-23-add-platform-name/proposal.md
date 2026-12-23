# Change: Add a configurable platform name

## Why
界面各处把平台名写死成 `AgentPod`（浏览器标题、登录框、侧栏品牌、作品市场顶栏、分享页文案）。换个部署/客户就得改前端源码并重新构建，且各处容易漏改。

## What Changes
- 新增系统配置项 `platform.name`（模块 `platform`，环境变量 `PLATFORM_NAME`），默认 `AgentPod`，在管理台「系统设置」里可改，改完即时生效（走既有运行期配置快照）。
- 服务端在回 `index.html` 时把平台名注入两处：`<title>` 与 `<meta name="platform-name">`。
- 前端新增 `web/src/lib/platform.js`：从注入的 meta 读平台名（读不到时回落到默认 `AgentPod`，仅开发态 vite 未注入时发生）。原先写死的 `AgentPod` 全部改成这个值。
- 邮件侧跟随平台名：发件人名默认值、注册验证码邮件品牌、SMTP 测试邮件标题。

## Non-Goals
- 不改 README / 部署脚本 / Docker 镜像名等非界面文案。
- 不做多租户：一套部署一个平台名。

## Impact
- Affected specs: platform-branding（新增）
- Affected code: `src/config.js`、`src/settings/store.js`、`src/http/server.js`、`src/mail/mailer.js`、`src/http/routes/accounts.js`、`web/index.html`、`web/src/lib/platform.js`、`web/src/modules/account/components/LoginOverlay.vue`、`web/src/modules/sessions/components/AppSidebar.vue`、`web/src/pages/MarketPage.vue`、`web/src/pages/SharePage.vue`、`web/src/modules/admin/SettingsPanel.vue`
