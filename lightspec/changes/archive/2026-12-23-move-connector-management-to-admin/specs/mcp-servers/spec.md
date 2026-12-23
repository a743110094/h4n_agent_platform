## ADDED Requirements

### Requirement: 前台连接器页只读
前台 `/connectors` SHALL 只呈现连接器目录的说明信息：标记、名称、code、说明、可见性，以及用户自己的 OAuth 授权入口。管理员专用的服务器维护、端点白名单与「管理连接器」入口 MUST NOT 出现在这一页。

#### Scenario: 普通用户打开连接器页
- **WHEN** 普通用户打开 `/connectors`
- **THEN** 页面显示可用连接器目录（标记、名称、code、说明、可见性），不显示服务器表单、端点白名单或管理入口

#### Scenario: 管理员打开连接器页
- **WHEN** 管理员打开 `/connectors`
- **THEN** 页面与普通用户一致，仍为只读目录；管理操作位于管理台「连接器」页签

#### Scenario: MCP 运行时关闭
- **WHEN** MCP 运行时关闭且用户打开 `/connectors`
- **THEN** 页面说明该部署未启用 MCP 运行时、无法发现连接器，且不出现任何管理控件

### Requirement: 管理台连接器页签
管理台 SHALL 提供独立页签「连接器」，地址 `/admin/connectors`，承载服务器目录维护与端点白名单维护。该页签只在管理员角色下可达；旧地址 `/admin/mcp` SHALL 解析到同一页签。

#### Scenario: 管理员进入管理台连接器页签
- **WHEN** 管理员打开 `/admin/connectors`
- **THEN** 页面显示 MCP 服务器列表与端点白名单，可增删改服务器、添加与撤销端点授权

#### Scenario: 非管理员访问
- **WHEN** 非管理员直接打开 `/admin/connectors`
- **THEN** 不进入管理台，回到普通页面；管理接口仍在服务端拒绝

#### Scenario: 旧链接不落空
- **WHEN** 访问旧地址 `/admin/mcp`
- **THEN** 解析为管理台「连接器」页签，而不是前台只读页

## MODIFIED Requirements

### Requirement: 管理台列表与编辑体验
MCP 界面 SHALL 使用与模型管理页一致的工具栏、列表和表单层级，不在列表展示密钥；该界面 SHALL 位于管理台「连接器」页签内。

#### Scenario: 浏览并编辑
- **WHEN** 管理员打开管理台「连接器」页签
- **THEN** 显示一处标题和服务器列表，只有新增或编辑时展开表单，取消不写入。

#### Scenario: 删除条目
- **WHEN** 管理员点击删除
- **THEN** 确认后才提交，取消不影响目录。
