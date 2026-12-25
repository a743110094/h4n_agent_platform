## 1. 共享契约（前后端唯一真源）
- [ ] 1.1 新增 `shared/ask/questions.js`：`ASK_SCHEMA_VERSION`、`LIMITS`（questionsMax 4 / optionsMin 2 / optionsMax 5 / headerMax 12 / questionMax 200 / labelMax 40 / descriptionMax 200 / otherMax 200）、`validateAskPayload(payload)`、`validateAskAnswers(payload, answers)`、`sanitizeAnswersForDisplay`。纯函数，不碰 fs / vue / zod（与 `shared/genui/fields.js` 同规矩）。
- [ ] 1.2 载荷校验细则：questions 1~4；每题 `id` 匹配 `^[a-z][a-z0-9_]{0,31}$`、`header` ≤12、`question` ≤200 且非空；options 2~5 个，`label` 必填 ≤40、`description` ≤200 可选；选项 label 不得重复；`multiSelect` 布尔。
- [ ] 1.3 答案校验细则：按 questionId 逐题校验；`selected` 为 label 数组（单选时长度 ≤1，多选时 ≥1），label 必须属于该题 options；`other` ≤200；每题必须「有 selected 或有 other」；返回 `{ok, fieldErrors, answers}`。
- [ ] 1.4 敏感字段名检查：question id / option label 命中 `isSensitiveName`（密码/令牌/密钥类）即拒绝。

## 2. 工具与装配
- [ ] 2.1 新增 `src/tools/ask-user-question.js`：注册 `ask_user_question`，label「主动提问」；入参 schema 按 §载荷形状；描述写清「什么时候用（选项式澄清/取舍）/ 什么时候不用（开放信息用文字、审批用权限系统、纯聊天别问）」+「本轮即结束，答案下一轮回来」+「Other 由客户端提供，不要自己造一个『其他』选项」。
- [ ] 2.2 工具落库：`genuiStore.create` 支持 `kind='ask-question'` 的记录（存 `questions`，不存 fields），interactionId 前缀 `aq_`。
- [ ] 2.3 `src/tools/index.js`：注册插件，能力位复用 `genui`（`genui.enabled` + `genui.allow_users`）。
- [ ] 2.4 `src/agent/run-service.js`：装配时注入 `genui` 配置（含 store），cron 来源（`subject.source === 'cron'`）**不注册**该工具。
- [ ] 2.5 系统提示段（仿 `src/genui/prompt.js`）：说明 `ask_user_question` 与 `render_ui` 的分工、答案 JSON 协议 `{"askAnswer":{"interactionId":"aq_x","answers":{...}}}`、收到后不要重复提问。

## 3. SSE 帧与提交
- [ ] 3.1 `src/agent/events.js`：新增 `ask` 帧类型；`tool_execution_end` 时从 `event.result?.details?.ask` 取载荷，用 `validateAskPayload` 校验后 emit（形状不合契约直接丢弃）。
- [ ] 3.2 `src/http/server.js`：`POST /v1/chat/stream` 接受 `body.askAnswer = {interactionId, answers}`；**在 openSse 之前**完成校验与一次性消费（与 genuiAnswer 同位置同语义），失败回结构化 4xx（`invalid_values` + fieldErrors / `interaction_not_found` / `interaction_consumed`）。
- [ ] 3.3 `src/agent/run-service.js`：新增答案解析分支 —— 开关检查 → 存在/归属/未消费 → 答案校验（按存储的 questions，不套新 schema）→ 准入 + 配额 → 原子 consume；prompt 编码为 `{"askAnswer":{...}}` 整条 JSON。
- [ ] 3.4 消费失败/准入失败回滚：沿用 `revertConsumption` 语义（可重试，不丢答案）。

## 4. 历史与恢复
- [ ] 4.1 `src/sessions/transcript.js`：toolResult 的 `details.ask` 挂到 `call.ask`；用户消息整条 JSON `{"askAnswer":{...}}` 识别为控制项（不渲染成用户气泡）。
- [ ] 4.2 `src/http/server.js` 历史接口：pending 的提问按持久化记录 overlay 状态（pending/submitted/cancelled），刷新后仍可作答。
- [ ] 4.3 断线重放：`run-registry` 的 `ask` 帧按 seq 重放，前端拿到后仍能渲染提问条。

## 5. 前端：提问条贴在输入框上
- [ ] 5.1 新增 `web/src/modules/ask/AskQuestionPanel.vue`：渲染在 `ChatPage` 的 `<ChatComposer>` **正上方**；一题一组（header + question + 选项按钮），多选呈复选、单选呈单选；客户端自动追加「其他（自行填写）」输入框；底部「提交 / 跳过」。
- [ ] 5.2 `web/src/stores/chat.js`：处理 `ask` 帧（校验 + 生命周期守卫，非法载荷降级为文字说明）；提交 `askAnswer`；失败分类处理（`invalid_values` 保留可改、`busy` 提示、其余转失效只读）。
- [ ] 5.3 `web/src/stores/sessions.js`：历史恢复时把 pending 的 `call.ask` 交给提问条；已提交/已取消的提问在消息流里以只读摘要展示（问题 + 用户所选）。
- [ ] 5.4 `web/src/pages/ChatPage.vue`：提问条挂在 composer 上方；本轮运行中（`state.live`）不展示提问条；会话切换/清空时收起。
- [ ] 5.5 `web/src/modules/chat/tools.js`：`TOOL_LABELS` 新增 `ask_user_question: '主动提问'`、`TOOL_ICONS` 新增图标 → 管理台智能体「可用工具」出现勾选项。

## 6. 验证
- [ ] 6.1 新增 `test/ask-user-question.test.js`：真 faux provider + 真 run-service + 真 HTTP 路由的最小闭环 —— 提问 → `ask` 帧 → 提交 → 服务端校验 → 下一轮模型收到答案 → 历史 overlay。
- [ ] 6.2 异常用例：非法 label、缺答、重复提交、跨用户 404、开关关闭、cron 不注册、智能体未勾选则工具不注册。
- [ ] 6.3 `node --test test/ask-user-question.test.js test/genui.test.js test/genui-tool-picker.test.js` 全绿。
- [ ] 6.4 `npm --prefix web run build` 通过（提问条不进首屏大包）。
- [ ] 6.5 `lightspec validate add-ask-user-question --strict --no-interactive` 通过。
