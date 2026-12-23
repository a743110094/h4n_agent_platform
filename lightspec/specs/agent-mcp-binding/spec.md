# agent-mcp-binding Specification

## Purpose
TBD - created by archiving change bind-agent-mcp. Update Purpose after archive.
## Requirements
### Requirement: 管理员目录
系统 SHALL 只允许管理员创建 MCP 条目及维护凭据；个人 Agent 的使用权限不因管理员身份自动提升。

#### Scenario: 普通用户浏览目录
- **WHEN** 用户为 Agent 选择服务
- **THEN** 只返回该账号可用的已启用项的 ID、名称、Code、说明、可见性，不返回 URL、owner_id 或 headers。

### Requirement: 显式绑定后连接
系统 SHALL 只连接服务端解析的当前 Agent 版本显式绑定且仍启用的服务。

#### Scenario: 两个 Agent
- **WHEN** A 绑定天气服务而 B 未绑定
- **THEN** 仅 A 能发现并调用天气工具；B 与通用聊天均不向天气服务发送请求

#### Scenario: 服务停用或删除
- **WHEN** 后台停用或删除已绑定服务
- **THEN** 下一轮不连接该服务，不回退到其他目录项

### Requirement: Enforce visibility at discovery, binding and execution
系统 SHALL 只允许已认证账号选择和使用已启用的公共服务及自己的私有服务。

#### Scenario: 公共改为私有
- **WHEN** 已绑定服务改为其他账号私有
- **THEN** 下一轮不连接且无法发现其工具；该账号无法通过提交服务 ID 新建绑定。

### Requirement: 连接器卡片信息层级
连接器卡片 SHALL 使用与智能体卡片一致的视觉层级，只使用目录接口已返回的字段和本地系统表，不新增数据字段。前台连接器页 SHALL 只展示目录说明信息与用户自己的 OAuth 授权入口，不承载管理员配置操作。

连接器目录卡片与市场卡片 SHALL 使用与智能体卡片一致的视觉层级：业务系统标记、名称、系统与分类徽章、简介、页脚（作者 · 工具数 · 进入详情）；只使用目录接口已返回的字段和本地系统表，不新增数据字段。前台连接器页 SHALL 只展示目录说明信息与用户自己的 OAuth 授权入口，不承载管理员配置操作。

#### Scenario: 浏览可用连接器目录
- **WHEN** 用户打开生态连接器页面且 MCP 运行时可用
- **THEN** 每张目录卡片显示标记、名称、code、说明与可见性，链接文案说明可在智能体应用配置中绑定

#### Scenario: 浏览市场与我的连接
- **WHEN** 用户在演示市场或我的连接之间切换
- **THEN** 卡片显示所属业务系统名称与分类徽章、简介、作者和工具数，卡片整体仍是可点击进入详情的按钮，状态徽章（已发布/草稿/已添加）保持可读

#### Scenario: 窄屏与深浅主题
- **WHEN** 在窄屏或深色主题下查看卡片列表
- **THEN** 卡片保持单列不溢出、文字不截断错位，标记与徽章配色在深浅两种主题下都有足够对比度

#### Scenario: 前台保留用户授权
- **WHEN** 用户在连接器目录卡片上点击「登录连接器」
- **THEN** 走既有 OAuth 授权流程，授权结果回到前台连接器页并显示提示

