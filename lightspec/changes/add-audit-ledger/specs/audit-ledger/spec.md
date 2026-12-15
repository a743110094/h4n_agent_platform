## ADDED Requirements

### Requirement: 管理操作审计
系统 SHALL 在账号角色变更、账号禁用/启用、账号分组变更、分组额度变更**成功之后**持久记录一条审计：
操作者（id / 姓名快照）、对象类型 / 对象 id / 对象名、动作类型、时间、变更前值、变更后值。
变更失败时 MUST NOT 记录；批量操作 MUST 逐对象记录；before / after MUST 是扁平的结构化字段，
且 MUST NOT 包含口令、令牌、密钥等敏感值。

#### Scenario: 角色变更
- **WHEN** 管理员把 zhangsan 的角色从 user 改成 admin
- **THEN** 写入一条 objectType=account_role、action=role_change 的记录，before={role:'user'}、after={role:'admin'}

#### Scenario: 值未变
- **WHEN** 管理员对已是 admin 的账号再次提交 role=admin
- **THEN** 不写记录

#### Scenario: 变更失败
- **WHEN** 目标账号不存在，或请求被校验拒绝
- **THEN** 不写记录

#### Scenario: 批量退回无分组
- **WHEN** 管理员删除一个分组，组内两名账号被退回无分组
- **THEN** 这两名账号各有一条 group_change 记录，而不是一条汇总

### Requirement: 任务运行审计
系统 SHALL 复用运行主表持久记录每次定时 / 云任务运行（成功与失败）的任务 id、任务名、任务类型、
运行 id、状态、起止时间、耗时、触发者。失败的运行 MUST 保留脱敏且截断后的可读原因。

#### Scenario: 失败运行
- **WHEN** 一次定时任务运行因上游 502 失败
- **THEN** 该运行可查到 status=failed 与脱敏后的原因文本

#### Scenario: 普通对话不算任务运行
- **WHEN** 用户在网页上发起一次对话
- **THEN** 它不出现在任务运行列表里

### Requirement: 审计查询接口
系统 SHALL 提供 `GET /v1/admin/audit/operations`、`/v1/admin/audit/operations/{id}`、
`/v1/admin/audit/task-runs`、`/v1/admin/audit/task-runs/{id}`，沿用现有鉴权与管理员判定。
列表 MUST 支持契约中的筛选维度与 page / pageSize 分页并返回 `{ items, total, page, pageSize }`；
时间 MUST 是 ISO8601 UTC；非法枚举值与非法时间 MUST 返回 400。

#### Scenario: 非管理员
- **WHEN** 一个普通账号请求审计接口
- **THEN** 返回 403；未登录返回 401

#### Scenario: 分页与筛选
- **WHEN** 管理员按 object=「研发」筛 operations 并取第 2 页
- **THEN** 只回匹配项，且响应的 page / pageSize 是收口之后的值

#### Scenario: 详情
- **WHEN** 管理员请求某条 operation 的详情
- **THEN** 除列表字段外还带 before / after

#### Scenario: 脱敏
- **WHEN** 失败原因里含 `Authorization: Bearer …`
- **THEN** 落库与响应中的该段被替换成 `***`，句子其余部分保持可读
