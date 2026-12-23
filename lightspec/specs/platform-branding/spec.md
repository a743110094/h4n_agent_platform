# platform-branding Specification

## Purpose
TBD - created by archiving change add-platform-name. Update Purpose after archive.
## Requirements
### Requirement: 平台名称可配置
系统 SHALL 提供一项系统配置 `platform.name`（模块 `platform`），默认值 `AgentPod`，可由管理员在管理台修改且无需重启；修改后新请求即生效。

#### Scenario: 管理员修改平台名
- WHEN 管理员在系统设置里把 `platform.name` 改成别的名字
- THEN 服务端持久化该值并进入新的运行期配置快照，界面各处显示新名字。

#### Scenario: 未配置时
- WHEN 数据库没有该项且未设置 `PLATFORM_NAME`
- THEN 平台名取代码默认值 `AgentPod`。

### Requirement: 界面显示平台名
服务端 SHALL 在返回 SPA 骨架 `index.html` 时把当前平台名注入文档标题与 `meta[name="platform-name"]`；前端 SHALL 从该 meta 读取平台名，并用它渲染品牌名、页面标题与分享文案。

#### Scenario: 访客打开分享页
- WHEN 访客打开 `/s/<token>`
- THEN 页面标题与页面内文案使用当前部署的平台名。

#### Scenario: 未注入时回落
- WHEN 页面里没有 `meta[name="platform-name"]`（例如开发态 vite 直出）
- THEN 前端回落到默认平台名 `AgentPod`。

### Requirement: 邮件显示平台名
系统 SHALL 在生成注册验证码邮件和 SMTP 测试邮件时使用当前平台名称。

#### Scenario: 发件人名称留空
- WHEN 管理员修改平台名称且未单独配置发件人名称
- THEN 新邮件的发件人名称、主题和正文均使用新名称。

#### Scenario: 自定义发件人名称
- WHEN 管理员单独配置了发件人名称
- THEN 发件人使用该名称，邮件主题和正文仍使用当前平台名称。

