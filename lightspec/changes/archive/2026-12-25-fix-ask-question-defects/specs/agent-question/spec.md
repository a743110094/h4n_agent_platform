## ADDED Requirements
### Requirement: 两种结构化交互的协议隔离
系统 SHALL 把 `askAnswer` 与 `genuiAnswer` 视为两种互斥的提交通道。同一轮请求同时携带两者时，系统 SHALL 在消费任何交互之前拒绝（400 `invalid_values`），两种交互都保持 pending。`askAnswer` 只能消费 `kind='ask-question'` 的记录，`genuiAnswer` 只能消费表单类记录；跨协议提交或取消 SHALL 返回 400 且不改变交互状态。

#### Scenario: 同一轮同时提交两种答案
- WHEN 请求体同时携带 `genuiAnswer` 与 `askAnswer`
- THEN 服务端在消费任一交互之前返回 400，表单与提问都保持 pending，用户修正后可重交。

#### Scenario: 跨协议提交
- WHEN 用 `genuiAnswer` 提交一个 `aq_` 提问，或用 `askAnswer` 作答/取消一个表单类交互
- THEN 服务端拒绝该次提交并返回可理解的错误，交互状态与数据不变。

### Requirement: 提问载荷的信封校验
系统 SHALL 在把提问载荷推送给客户端（`ask` 帧）或写进历史（transcript 的 toolResult details）之前校验完整信封：`schemaVersion` 必须是当前版本、`interactionId` 必须是非空字符串、`status` 必须是合法生命周期状态、`questions` 必须通过题目校验；任一不满足 SHALL 丢弃该载荷（不 emit、不挂载到 toolCall）。

#### Scenario: 信封缺失或非法
- WHEN 工具结果 details 里的提问载荷缺少 `interactionId`、版本不符或 `status` 未知
- THEN 不产生 `ask` 帧，历史里也不挂该提问，客户端不会拿到半张提问条。

### Requirement: 同一题「其他」与选项互斥
系统 SHALL 把同一题的 `selected` 与非空 `other` 视为互斥：客户端渲染保证两者只留其一（单选与多选 alike），服务端校验 SHALL 拒绝两者同时出现的提交并返回按题目 id 的可修复错误，交互保持 pending。

#### Scenario: 两者同时提交
- WHEN 答案中某题既有 `selected` 又有非空 `other`
- THEN 服务端返回 400 与该题的 `fieldErrors`，提问保持待答。

### Requirement: 提问条与输入框共存
系统 SHALL 把提问条渲染在输入框正上方且两者同时可见；仅当会话目标不可用（banner 显示）时两者都不渲染。界面上的待答提问 SHALL 取最近一个 `status='pending'` 的提问块，非 pending 的提问块不遮挡更早仍未作答的提问。

#### Scenario: 提问时输入框仍在
- WHEN 存在待答提问
- THEN 提问条贴在输入框正上方，输入框保持可用，用户答完可直接继续输入。

### Requirement: 失效提问的展示
系统 SHALL 把非法或已失效的提问块按只读失效展示并给出原因，不得显示为「已向用户提问」这类可作答状态；实时降级原因（`reason`）与提交后被置失效的原因（`invalidReason`）都 SHALL 可见。

#### Scenario: 非法载荷降级
- WHEN 提问块因载荷非法被降级
- THEN 消息流摘要显示失效文案与原因，不提供作答入口。

### Requirement: 敏感名称判据同源
系统 SHALL 对提问的题目 id 与选项文案使用与 GenUI 表单字段名相同的凭据类敏感名称判据（含 camelCase 形式，如 `signingKey`、`publicKey`）。

#### Scenario: camelCase 凭据名
- WHEN 题目 id 或选项文案命中 camelCase 形式的凭据名
- THEN 载荷校验拒绝该提问。

### Requirement: 结构化交互设置的管理台文案
`genui.enabled` 与 `genui.allow_users` 两项设置的展示文案 SHALL 覆盖表单与提问两种结构化交互（两者共用同一套交互底座与同一个开关），设置项 code、环境变量映射与已存值 SHALL 保持不变。

#### Scenario: 管理员看到统一文案
- WHEN 管理员打开系统设置的功能模块
- THEN 两项设置的名称与说明都覆盖「表单 / 提问」，不再只提 GenUI 表单。
