# 主动提问（ask_user_question）

Agent 在对话里主动向用户提问，问的是**选项**：用户点一下就继续。
问题贴在**输入框正上方**，不走消息流里的卡片。

与 GenUI 表单（`render_ui`）是两种东西，别混用：

| | `render_ui`（表单） | `ask_user_question`（提问） |
|---|---|---|
| 长相 | 消息流里的卡片 | 输入框上方的提问条 |
| 收集 | 任意字段（文本/数字/日期/多选…） | 几个选项 + 一个「其他」 |
| 适合 | 「给我一份配置」 | 「你选 A 还是 B」 |
| 提交 | `genuiAnswer` | `askAnswer` |

## 什么时候用

- 有几个明确候选、用户挑一个就能继续（选哪种格式、要不要继续、先做哪个）。
- 需要用户在互斥选项之间取舍。

**不要用**：

- 需要用户自由输入一段文字 —— 直接在正文里问。
- 要收集多个字段 —— 用 `render_ui`。
- 审批 / 授权 / 付费 —— 走系统权限，不是提问。
- 已经能从上下文推断出来的 —— 别问。

## 载荷（模型 → 平台）

```json
{
  "questions": [
    {
      "id": "format",
      "header": "输出格式",
      "question": "这份周报要用什么格式交付？",
      "options": [
        { "label": "PDF", "description": "适合直接发出去" },
        { "label": "Markdown", "description": "方便继续编辑" }
      ],
      "multiSelect": false
    }
  ]
}
```

规则（前后端同一份校验：`shared/ask/questions.js`）：

- 一次 1~4 题；每题 2~5 个选项。
- `id` 匹配 `^[a-z][a-z0-9_]{0,31}$`，同时是答案 JSON 的键。
- `header` ≤12 字符（分类词），`question` ≤200 字符（自包含），`label` ≤40，`description` ≤200。
- 选项文案不得重复；题目 id / 选项文案不得带凭据类词（密码、令牌、密钥…）。
- **「其他（自行填写）」由客户端自动提供**，模型不要自己再造一个「其他」选项。

## 答案（平台 → 模型）

```json
{
  "answers": {
    "format": { "selected": ["PDF"], "other": "" }
  }
}
```

- `selected` 用**选项文案**（不是下标）。
- 每题必须有 `selected` 或 `other` 之一。
- 单选题 `selected` 最多 1 个；多选题至少 1 个。
- `selected` 与非空 `other` **互斥**：客户端渲染保证两者只留其一（单选多选都清），
  服务端也拒绝两者同时出现的提交（400 + 按题 id 的 fieldErrors，不消费）。

提交走 `POST /v1/chat/stream`：

```json
{ "askAnswer": { "interactionId": "aq_…", "answers": { "format": { "selected": ["PDF"], "other": "" } } } }
```

跳过（用户不答）：

```json
{ "askAnswer": { "interactionId": "aq_…", "cancelled": true } }
```

校验与消费**在开 SSE 之前**完成，失败回结构化 4xx：

| code | 状态 | 含义 |
|---|---|---|
| `invalid_values` | 400 | 答案不合法，`details.fieldErrors` 按题目 id 给出原因，**不消费** |
| `interaction_not_found` | 404 | 提问不存在或不属于你 |
| `interaction_consumed` | 409 | 已回答/已跳过，不能重复操作 |
| `forbidden` | 403 | 不属于这个会话 |
| `ask_disabled` | 400 | 部署没开这个能力 |
| `run_busy` | 429 | 并发/配额满，可重试 |

消费成功后，模型下一轮收到的是**一整段 JSON 的用户消息**：

```
{"askAnswer":{"interactionId":"aq_…","answers":{…}}}
{"askAnswer":{"interactionId":"aq_…","cancelled":true}}
```

## 怎么让 Agent 主动用

两处，缺一不可：

1. **系统提示段**（`src/genui/ask-prompt.js`）—— 只有这一轮真的注册了 `ask_user_question`
   才注入。讲清「什么时候问 / 什么时候别问」与上面这段 JSON 协议。
2. **工具描述**（`src/tools/ask-user-question.js`）—— 讲清这个工具能干什么、调用后本轮就结束。

只注册工具不注入提示段，模型基本不会主动问：它不知道「选项式提问」这件事。

## 怎么开

1. 系统设置 → 功能模块 → 打开「Agent 结构化交互（表单 / 提问）」（`genui.enabled`）。
   提问与表单共用这一个开关，不新增设置项。
2. 用户白名单（`genui.allow_users`）留空＝所有登录用户。
   （管理台里这两项的展示名是「Agent 结构化交互（表单 / 提问）」与
   「结构化交互用户白名单」——设置项 code 与环境变量仍是 `genui.*` / `GENUI_*`。）
3. 管理台 → 智能体 → 可用工具 → 勾上「主动提问」（`agent.tools` 含 `ask_user_question`）。

不满足第 3 条时，工具**不会注册**（运行时是纯过滤，见 `src/agents/prompt.js` 的 `selectAgentTools`），
模型压根不知道有提问这回事。

**定时任务不注册这个工具**（`subject.source === 'cron'`）：触发时没有人坐在输入框前，
提了也只会被永远 pending 掉。

## 实现落点

| 层 | 文件 |
|---|---|
| 契约（前后端共用） | `shared/ask/questions.js` |
| 工具 | `src/tools/ask-user-question.js` |
| 装配与能力闸门 | `src/tools/index.js`、`src/agent/run-service.js` |
| SSE 帧 | `src/agent/events.js`（帧类型 `ask`） |
| 提交与校验 | `src/agent/run-service.js`（`acceptAskAnswer`）、`src/http/server.js` |
| transcript 协议 | `src/sessions/ask-transcript.js`、`src/sessions/transcript.js` |
| 前端提问条 | `web/src/modules/ask/AskQuestionPanel.vue`（贴在 `ChatPage.vue` 的 composer 上方） |
| 前端消息流摘要 | `web/src/modules/ask/AskNote.vue` |
| 管理台勾选项 | `web/src/modules/chat/tools.js`（`TOOL_LABELS`） |

## 测试

`node --test test/ask-user-question.test.js` —— 闭环（提问 → 帧 → 作答 → 校验 → 下一轮消费 → 历史 overlay）
+ 异常（非法答案、跳过、跨用户/跨会话、重复提交、并发、开关关闭、cron、非法载荷、断线重放）。
