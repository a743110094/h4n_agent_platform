## ADDED Requirements

### Requirement: 审计台账按模式分页查询
管理台审计页 SHALL 提供「管理操作」「任务运行」「系统配置」三个子页签。「管理操作」与「任务运行」按后端契约逐页查询（`page` 从 1 起、`pageSize` 20），分别调用 `/v1/admin/audit/operations` 与 `/v1/admin/audit/task-runs`。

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

### Requirement: 系统配置变更可见
「系统配置」子页签 SHALL 展示 PR #22 引入的 `admin.settings.write` / `admin.settings.reset` / `admin.settings.clear` / `admin.settings.refresh` / `admin.settings.test_email` 事件，含时间、操作者、操作类型（中文标签）、对象（配置项 code）、结果、IP 地址，并可展开查看 `metadata`、`requestId` 等附加字段。

这些事件只落在 `ap_audit_event`（管理接口调用维度），台账写入点没有覆盖配置项，因此该子页签 SHALL 读取 `GET /v1/admin/audit` 的 `{ events }`，并按 `limit = page × pageSize + 1` 取前缀、前端切片翻页；MUST NOT 为该模式发送 `page` / `pageSize`（旧接口不认，会被静默忽略）。

#### Scenario: 配置变更出现在台账
- **WHEN** 管理员修改一个系统配置项
- **THEN** 「系统配置」子页签出现一条 action=`admin.settings.write`、target=配置项 code 的记录，操作类型显示为「修改配置项」而不是原始 action 字符串

#### Scenario: 未知 action 回退原值
- **WHEN** 服务端出现一个前端尚未收录的 `admin.settings.*` 或其它 action
- **THEN** 操作类型列显示该原始字符串，而不是「未知」或空白

#### Scenario: 系统配置筛选
- **WHEN** 管理员在「系统配置」里按操作者、操作类型或起止时间筛选
- **THEN** 以 `actor` / `action` / `from` / `to` 发出（时间转 ISO8601 UTC），并把页码重置为 1

#### Scenario: 系统配置翻页
- **WHEN** 该模式取回的数量超过一页
- **THEN** 显示「上一页 / 下一页」与「第 x 页」，加载中禁用；由于旧接口没有 `total`，不显示「共 N 条」

#### Scenario: 系统配置详情不发请求
- **WHEN** 管理员展开一条系统配置记录
- **THEN** 直接展示该行已取回的字段，不发任何详情请求（尤其不打到 `/v1/admin/audit/operations/{id}`）

#### Scenario: 筛选键不得串用
- **WHEN** 在 `web/src` 中检索系统配置模式的请求参数
- **THEN** 不出现 `startTime` / `endTime` / `operator` 与旧接口混用的情况
