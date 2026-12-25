# agent-question Specification

## Purpose
让 Agent 在对话里用选项式提问（`ask_user_question`）向用户确认取舍：问题贴在输入框上方，答案结构化回传并作为下一轮用户消息进入对话；与 GenUI 表单（`render_ui`）并存、互不影响，并受系统级开关与智能体工具白名单控制。
## Requirements
### Requirement: 主动提问工具
系统 SHALL 提供独立工具 `ask_user_question`（展示名「主动提问」），其载荷为「问题列表」形状：每个问题含稳定 `id`、短标题 `header`、自包含的 `question`、2~5 个选项（`label` 必填、`description` 可选）与可选 `multiSelect`；一轮最多 4 个问题。该工具 SHALL 与结构化表单工具 `render_ui` 并存且互不影响，两者 SHALL 使用各自独立的载荷契约。

#### Scenario: Agent 发起选项式提问
- WHEN 模型调用 `ask_user_question` 提交一组问题与选项
- THEN 平台创建一个待答交互并把载荷以 `ask` 帧推送给当前会话的客户端；本轮随即结束，模型不得假设用户已经作答，也不得在同一轮重复提问。

#### Scenario: 载荷不符合契约
- WHEN 模型提交的题量超过 4、某题选项少于 2 个或多于 5 个、标题超过 12 字符、选项标签重复或命中凭据类敏感名称
- THEN 工具返回失败结果与逐项错误，模型据此在同一轮内修正参数后重试。

#### Scenario: 与结构化表单工具的边界
- WHEN 任务需要的是自由文本填写（名称、描述、任意内容）而不是在既定选项中取舍
- THEN Agent SHALL 使用文字或 `render_ui` 表单，而不使用本工具；本工具 SHALL 仅用于选项式澄清与取舍。

### Requirement: 提问在输入框处呈现
系统 SHALL 将待答提问渲染在会话输入框（composer）**正上方**的提问条中，SHALL NOT 仅渲染在助手消息流内；提问条 SHALL 同时呈现问题标题、题干、各选项（单选为单选、多选为多选）、客户端自动提供的「其他（自行填写）」输入，以及提交与跳过操作。已提交或已取消的提问 SHALL 在消息流中以只读形式展示问题与用户所选内容。

#### Scenario: 用户看到提问条
- WHEN 一轮产生待答提问
- THEN 提问条出现在输入框上方，用户可点选选项、填写「其他」后提交，或选择跳过。

#### Scenario: 刷新后提问仍在
- WHEN 用户在提问待答状态刷新页面并重新打开该会话
- THEN 该提问仍以可作答状态呈现在输入框上方，用户可继续作答。

#### Scenario: 提问条不与运行中轮次冲突
- WHEN 当前有一轮对话正在运行
- THEN 输入框上方不展示提问条，避免与进行中的输出互相遮挡。

### Requirement: 答案提交与一次性消费
系统 SHALL 通过聊天流的提交接口接收提问答案，答案 SHALL 按被提问交互所存储的问题定义校验（每题须有选中项或「其他」文本，选中项必须属于该题选项）；校验失败 SHALL 返回可修复的结构化错误且不消费该提问。校验通过后 SHALL 原子地消费该提问（同一提问最多被消费一次），并把答案以结构化 JSON 用户消息回传给模型继续任务。

#### Scenario: 提交合法答案
- WHEN 用户为每题选择了一个属于该题选项的值并提交
- THEN 服务端校验通过并原子消费该提问，模型在下一轮收到该提问的结构化答案。

#### Scenario: 提交非法答案
- WHEN 用户提交的选中项不属于该题选项，或某题既没有选中项也没有「其他」文本
- THEN 服务端拒绝提交并返回按问题标识的错误，用户可修正后重试，该提问保持待答。

#### Scenario: 重复提交与越权提交
- WHEN 同一提问被提交第二次，或用户提交了不属于自己的提问
- THEN 重复提交被拒绝并提示已处理，越权提交按不存在处理。

### Requirement: 提问能力的管理台配置与灰度
系统 SHALL 在管理台智能体编辑界面提供「主动提问」工具的勾选项，勾选结果 SHALL 写入该智能体的工具白名单并在运行时据此注册或移除该工具。提问能力 SHALL 受系统级开关与用户灰度控制，关闭或未获授权时 SHALL NOT 注册该工具；定时任务来源的运行 SHALL NOT 注册该工具（无人可作答）。

#### Scenario: 勾选后智能体可用
- WHEN 管理员在智能体编辑界面勾选「主动提问」并保存，且系统级开关开启、当前用户在灰度名单内
- THEN 该智能体的运行时注册 `ask_user_question`，模型可发起选项式提问。

#### Scenario: 未勾选时行为不变
- WHEN 智能体的工具白名单不含 `ask_user_question`
- THEN 运行时不注册该工具，模型不会发起提问，会话行为与改动前一致。

#### Scenario: 开关关闭或定时任务
- WHEN 系统级开关关闭、当前用户不在灰度名单内，或运行来源为定时任务
- THEN 该工具不注册，模型不会发起提问。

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

### Requirement: 答案字段类型校验
系统 SHALL 显式校验答案条目的字段类型：`selected` 必须缺省或为字符串数组，`other` 必须缺省、为 `null` 或字符串；类型不符 SHALL 返回 400 与按题目 id 的 `fieldErrors`，且 SHALL NOT 消费该提问，SHALL NOT 将类型不符的值静默归一化为空值后放行。

#### Scenario: selected 类型不符
- WHEN 某题的 `selected` 是字符串（如 `"A"`）而 `other` 有值
- THEN 服务端返回 400 与该题的 fieldError，不把它当作「仅填写其他」放行，提问保持待答。

#### Scenario: other 类型不符
- WHEN 某题的 `other` 不是字符串（如数字）或不是 `null`
- THEN 服务端拒绝该提交并返回该题的错误，提问保持待答。

