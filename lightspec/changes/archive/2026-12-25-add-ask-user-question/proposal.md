# Change: 新增主动提问工具 ask_user_question（Codex/Orca 形状，问题贴在输入框上）

## Why
现在的 GenUI 表单（`render_ui`）只有一种形态：**消息流里的卡片**，挂在助手气泡下方，
用户填完提交。它的载荷是通用 `fields[]`（type/label/enum/...），渲染交给 json-render。

这套形态回答不了 Agent 侧最常见的一类问题——**「在几个明确选项里挑一个」**：

- 选项式提问要求「问题 + 2~5 个短选项 + 可选说明」，用 `fields[]` 表达要退化成
  `enum` 字段，丢掉「一句话说明每个选项」「多选」「其他（自行填写）」这些交互要素；
- 卡片挂在消息流里，用户要往回滚到那条消息才能作答；而 Codex / Claude Code / Orca
  都把提问**贴在输入框附近**，用户的注意力本来就在那里；
- 「Agent 主动用」缺一个专门表达「我在问你一个选择题」的工具 —— 现在 Agent 只能用
  `render_ui` 拉一张表单，或者用纯文字问（后者没有结构化回传，模型无法可靠地拿到
  「用户选了哪个」的答案）。

行业做法（已核对 Codex `request_user_input` / Claude `AskUserQuestion` / Orca
native-chat 的真实 schema）：

| 维度 | Codex `request_user_input` | Claude `AskUserQuestion` | Orca native-chat |
|---|---|---|---|
| 一轮题量 | 1~3 | ≤4 | questions[] 数组 |
| 每题 | header + question | header + question | question + header? |
| 选项 | label + description | label + description | id + label + description? |
| 多选 | 支持 | 支持 | multiSelect |
| 其他 | 客户端自动提供 | 客户端自动提供 | freeTextQuestionId / freeTextInput |
| 超时 | 自动继续 | — | skippable |
| 返回 | 结构化答案 | 结构化答案 | answers[{questionId, optionIds[], other?}] |

结论：**做一个独立工具 `ask_user_question`**，载荷直接采用「questions[] + options[]」
形状（模型写起来短、直观），前端**贴在输入框上方**渲染提问条，答案结构化回传。

## What Changes
- **新工具 `ask_user_question`**（独立于 `render_ui`，不复用 `fields[]` 契约）：
  - 入参 `{ questions: [{ id, header, question, options: [{label, description?}], multiSelect? }] }`
  - 约束：questions 1~4；每题 options 2~5；header ≤12 字符；question ≤200；
    label ≤40；description ≤200；`id` 匹配 `^[a-z][a-z0-9_]{0,31}$`
  - 调用即结束本轮（与 `render_ui` 一致）：「本轮只提问，答案下一轮回来」
- **共享契约** `shared/ask/questions.js`（前后端共用的纯校验，不依赖运行时）：
  载荷校验、答案校验、`ASK_SCHEMA_VERSION`、长度上限。答案形状
  `{ answers: { <questionId>: { selected: string[], other?: string } } }`
  （`selected` 是选项 label；`other` 是用户走「其他（自行填写）」时输入的文本）
- **SSE 新帧类型 `ask`**：工具结果落 `details.ask`，经 `events.js` 校验后 emit；
  `run-registry` 重放、断线续跑与历史恢复与 `genui` 帧同路径处理
- **提交通道**：`POST /v1/chat/stream` 新增 `body.askAnswer = {interactionId, answers}`；
  服务端按存储的 questions 校验答案后**原子消费**（pending→submitted），跨用户/跨会话
  404，重复提交拒绝；准入与配额与 `genuiAnswer` 同一套
- **前端渲染贴在输入框上**：新组件渲染在 `ChatPage` 的 composer **正上方**
  （不是消息流里的助手气泡下方）。历史恢复时 pending 的提问同样贴回输入框上方
- **管理台可勾选**：工具元数据表新增 `ask_user_question`，智能体编辑页「可用工具」
  出现「主动提问」勾选项（勾选＝该智能体可用；系统级总闸见下）
- **系统级总闸**：**复用现有 `genui.enabled` + `genui.allow_users`**（不新增设置项），
  管理台文案调整为「Agent 结构化交互（表单 / 提问）」——两者共用同一套交互底座
  （ap_kv 存储、SSE 帧、准入配额、原子消费），拆两个开关只会让灰度组合爆炸

## Non-Goals
- 不做 Codex 那种「工具调用挂起直到用户回答」的阻塞式交互：本仓库的工具调用返回即
  结束本轮，回答作为下一轮的用户消息回来（与现有 `render_ui` 语义一致，也与 Orca 的
  `replyAsMessage` 一致）
- 不做超时自动继续（没有用户在场的 cron 场景直接不注册该工具）
- 不做 plan-approval / 权限审批类提问（那是权限系统的事，不是这个工具）
- 不改 `render_ui` 的 `fields[]` 契约、不改 json-render Catalog、不改现有 GenUI 卡片的
  渲染位置
- 不做 i18n 英文文案（沿用仓库现状：模型侧英文描述 + 界面中文）

## Impact
- Affected specs: `agent-question`（新增）
- Affected code:
  - 新增：`shared/ask/questions.js`、`src/tools/ask-user-question.js`、
    `web/src/modules/ask/AskQuestionPanel.vue`
  - 后端：`src/tools/index.js`（插件注册）、`src/agent/events.js`（`ask` 帧）、
    `src/agent/run-service.js`（工具装配 / 答案校验与消费 / 系统提示）、
    `src/genui/store.js`（记录加 questions 字段）、`src/http/server.js`
    （`askAnswer` 入参 / 历史 overlay）
  - 前端：`web/src/stores/chat.js`（`ask` 帧 / 提交）、`web/src/stores/sessions.js`
    （历史恢复）、`web/src/pages/ChatPage.vue`（提问条贴在 composer 上方）、
    `web/src/modules/chat/tools.js`（工具元数据 → 管理台勾选项）
  - 文档：`docs/ask-user-question.md`（契约 + 典型用法）
