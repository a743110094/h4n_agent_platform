# 设计说明

## 1. 为什么不把它做成 `render_ui` 的第四个 kind
`render_ui` 的三种 kind（clarification / skill-params / artifact-config）共享同一个
`fields[]` 契约，并且**都要经过 json-render 的 Catalog 校验**（`shared/genui/catalog.js`
的 `deriveSpec` + `genuiCatalog.validate`）。选项式提问需要的是：

- 一个**问题列表**（不是一个表单）；
- 每个选项带一句**说明**（`fields[]` 的 `enum` 只能给值，不能给每个值配说明）；
- **多选**（`fields[]` 里有 `string[]`，但和「问题」的语义对不上）；
- **「其他（自行填写）」**（枚举里塞一个假选项是 hack）。

硬塞进 `fields[]` 会让 `catalog.js` 变成两套形状的杂烩。所以：**独立工具 + 独立契约**，
但**复用运行时底座**（存储、SSE、准入配额、原子消费、历史恢复）。

## 2. 复用与新增的边界

| 层 | 复用 | 新增 |
|---|---|---|
| 存储 | `src/genui/store.js` 的 ap_kv 记录 + 原子 consume（pending→submitted） | 记录里多存 `questions` |
| SSE | `events.js` 的 `tool_execution_end` → 校验 → emit | 新帧类型 `ask` |
| 提交 | `run-service.js` 的准入/配额/原子消费 | `askAnswer` 分支 + 答案校验 |
| 历史 | `parseTranscript` 挂 `call.genui` + `refreshGenui` overlay | 挂 `call.ask` + overlay |
| 前端 | `chat.js` 的 `driveRun` 帧分发、`answerGenui` 的提交/回滚 | `ask` 帧分支 + `AskQuestionPanel` |

**复用 ap_kv 同一 collection（`genui`）**：按 `kind` 区分（`ask-question` vs 现有三种）。
理由是那套「原子消费 + 跨用户隔离 + 跨副本一致」的语义已经跑在生产上，重新写一套
只会得到一个行为不一致的孪生实现。

## 3. 载荷形状（模型 → 平台）

```json
{
  "questions": [
    {
      "id": "auth",
      "header": "认证方式",
      "question": "用哪种登录方式接入？",
      "options": [
        { "label": "JWT", "description": "无状态，前后端分离首选" },
        { "label": "Session Cookie", "description": "同域场景简单" }
      ],
      "multiSelect": false
    }
  ]
}
```

- `id`：稳定标识，答案按它回传；`^[a-z][a-z0-9_]{0,31}$`
- `header`：≤12 字符的短标题（Codex 同款约束），用于提问条上的分组标题
- `question`：自包含的一句话，≤200 字符
- `options`：2~5 个；`label` ≤40、必填；`description` ≤200、可选
- `multiSelect`：默认 false；true 时答案 `selected` 允许多项
- 「其他（自行填写）」**由客户端自动提供**，不占模型的选项位（Codex/Claude 同款做法）
- 约束全部在 `shared/ask/questions.js` 里，前后端共用同一份判定

## 4. 答案形状（平台 → 模型）

```json
{ "answers": { "auth": { "selected": ["JWT"], "other": "" } } }
```

- `selected` 是 **label**（不是下标）——label 是模型自己写的、唯一可读的锚点，
  回传下标在选项顺序变化时会静默错位
- `other` 非空表示用户走了「其他（自行填写）」
- 校验：每题必须有 `selected`（多选时 ≥1）或 `other`；`selected` 里的 label 必须
  属于该题的 options；`other` ≤200 字符
- 非法答案 → `400 invalid_values` + `fieldErrors`（按 questionId 给错），**不消费**，
  用户可改完重交

## 5. 生命周期与「本轮结束」
与 `render_ui` 完全一致：工具调用返回即本轮结束，答案在下一轮作为用户消息回来：

```
{"askAnswer":{"interactionId":"aq_x","answers":{"auth":{"selected":["JWT"],"other":""}}}}
```

服务端把它作为本轮 prompt（整条 JSON），模型据此继续。transcript 里同样编码成
控制项（`{"askAnswer":{...}}`），刷新后历史能还原。

## 6. 渲染位置：贴在输入框上
这是本变更与现有 GenUI 卡片最大的**用户可见差异**：

- 提问条渲染在 `ChatPage` 的 `<ChatComposer>` **正上方**（用户视线的落点），
  而不是助手气泡下方；
- 提问条是**一轮只有一个**的浮层（多个问题在一张条里分组显示）；
- 提交后提问条消失，答案作为下一轮用户消息进入对话；
- 历史里 pending 的提问，刷新后同样贴回输入框上方（否则用户会以为提问丢了）。

## 7. 能力闸门与灰度
- 复用 `genui.enabled` + `genui.allow_users`（不新增系统设置项）
- 智能体白名单：`selectAgentTools` 纯过滤，`agent.tools` 里没有 `ask_user_question`
  → 工具在装配期被剔掉，模型完全不知道有这个能力
- 管理台「可用工具」勾选项来自 `TOOL_LABELS`，新增该工具名即出现勾选项
- **cron / 定时任务不注册该工具**：没人能回答（`subject.source === 'cron'`）。
  现有 `render_ui` 在 cron 场景也有同样问题，本次不动它，只对新工具关掉。

## 8. 风险与边界
- 提问条遮挡输入框：限制同时只有一张；提交/取消后立即消失
- 敏感信息：选项 label 走 `isSensitiveName` 同类检查（禁止问密码/令牌）
- 答案里的 `other` 是自由文本 → 走与现有 values 一致的截断展示（≤200）
