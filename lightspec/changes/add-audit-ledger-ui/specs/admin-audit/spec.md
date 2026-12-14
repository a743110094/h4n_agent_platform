## ADDED Requirements

### Requirement: 审计台账按模式分页查询
管理台审计页 SHALL 提供「管理操作」与「任务运行」两个子页签，各自按后端契约逐页查询（`page` 从 1 起、`pageSize` 20），并且只调用 `/v1/admin/audit/operations` 与 `/v1/admin/audit/task-runs` 两组端点。

#### Scenario: 切换模式
- **WHEN** 管理员在审计页切到一种此前尚未加载过的模式
- **THEN** 只请求该模式的当前筛选与第 1 页，另一种模式的列表、筛选与页码保持不变

#### Scenario: 分页边界
- **WHEN** 结果总数超过一页
- **THEN** 界面显示上一页/下一页、第 x/y 页与共 N 条，加载中禁用翻页，最后一页不能再往后翻

### Requirement: 服务端筛选
审计页 SHALL 把筛选条件交给服务端（文本、下拉、起止时间），文本输入 250ms 防抖后请求，下拉与时间变更立即请求；任何筛选变化把页码重置为 1。

#### Scenario: 文本防抖
- **WHEN** 管理员连续敲入操作者关键字
- **THEN** 只在停止输入 250ms 后发出一次请求，而不是每个字符一次

#### Scenario: 时间筛选
- **WHEN** 管理员选择开始或结束时间
- **THEN** 以 ISO8601 UTC 字符串发出，服务端按该区间筛选

### Requirement: 详情与前后值对照
审计页 SHALL 允许展开单条记录详情：管理操作逐字段对照 `before` / `after`（缺省显示 `—`，对象与数组以 JSON 展示），任务运行显示 `taskId`、`runId`、`errorCode`、`traceId`、失败原因全文、开始与结束时间及耗时；详情按条缓存，失败可重试。

#### Scenario: 打开详情
- **WHEN** 管理员点击某一行「详情」
- **THEN** 按该行 id 请求详情并展开，按钮 `aria-expanded` 为真；再次点击收起

#### Scenario: 详情请求失败
- **WHEN** 详情接口报错
- **THEN** 页面显示错误提示且列表保留，再点一次详情会重新请求

#### Scenario: 前后值缺失
- **WHEN** 某个字段只在 `before` 或 `after` 一侧存在，或两侧均为 `null`
- **THEN** 该字段仍然列出，缺失的一侧显示 `—`

### Requirement: 加载、空态与错误可被读屏感知
审计页 SHALL 用 `role="status"` 播报加载与空态、用 `role="alert"` 播报错误，筛选控件有可访问名称，列表失败时保留上一批数据。

#### Scenario: 查询失败
- **WHEN** 列表请求失败
- **THEN** 显示可读屏的警告提示，页面上原有的行不被清空

### Requirement: 旧审计接口退役
前端 SHALL 不再调用 `GET /v1/admin/audit`，并删除对应的状态字段与接口方法，不保留兼容别名。

#### Scenario: 检索旧接口
- **WHEN** 在 `web/src` 中检索 `adminListAudit` / `adminAuditEvents`
- **THEN** 没有命中
