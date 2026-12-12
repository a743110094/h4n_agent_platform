## ADDED Requirements
### Requirement: 管理台列表与编辑体验
MCP 界面 SHALL 使用与模型管理页一致的工具栏、列表和表单层级，不在列表展示密钥。

#### Scenario: 浏览并编辑
- **WHEN** 管理员打开 MCP 标签页
- **THEN** 显示一处标题和服务器列表，只有新增或编辑时展开表单，取消不写入。

#### Scenario: 删除条目
- **WHEN** 管理员点击删除
- **THEN** 确认后才提交，取消不影响目录。
