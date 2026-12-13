## ADDED Requirements
### Requirement: Unique MCP code and owner
系统 SHALL 为每台 MCP 保存唯一 code、visibility 和 owner_id，私有条目必须有所有者。

#### Scenario: 新建或改名
- **WHEN** 管理员创建 MCP 或修改已有条目的显示名
- **THEN** 新建默认私有且归属当前账号，重复 code 被拒绝；修改显示名不改变工具命名空间或绑定 UUID。

#### Scenario: 历史目录
- **WHEN** 数据库升级
- **THEN** 原条目迁为公共，保留 UUID，不伪造创建者。
