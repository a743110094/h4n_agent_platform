# Change: 修复 ask_user_question 评审发现的 P1/P2 缺陷

## Why
主动提问工具（PR #63）合并后的自查评审发现 3 个 P1 与 7 个 P2，全部已实测复现或核对到代码：

- **P1-1**：`ChatPage.vue` 里 `AskQuestionPanel` 与 `ChatComposer` 是 `v-if`/`v-else` 互斥——有待答提问时输入框整个消失；`targetUnavailable()` 为真时 `v-else` 反而渲染 composer，破坏「banner 显示时不显示 composer」。
- **P1-2**：同一轮同时带 `genuiAnswer` 与 `askAnswer` 时，`acceptGenuiAnswer` 先把表单消费成 `submitted`，随后才抛 400「一轮只能提交一种结构化交互」——表单答案被吞掉且无法重交。
- **P1-3**：两种交互共用 ap_kv 存储但解析时不校验 `record.kind`——用 `genuiAnswer` 能消费 `aq_` 提问（`validateValues(undefined, {})` 返回 ok），用 `askAnswer` 也能作答/取消 `gi_` 表单，可跨协议破坏交互状态。
- **P2**：多选「其他」与选项可同时提交（客户端只清单选分支、服务端也放行）；ask 敏感词判据漏了 GenUI 已有的 camelCase 分支（`signingKey` 在 ask 通过、在 genui 被拒）；`events.js`/`transcript.js` 只校验 `questions` 不校验信封；非法 ask 块在前端被默认成 pending 文案且降级原因丢失；`pendingAsk` 找到最近一个 ask 块后若非 pending 直接返回 null，更早的 pending 提问无法作答；管理台设置文案未兑现提案的「Agent 结构化交互（表单 / 提问）」；测试未覆盖上述路径。

## What Changes
1. **提问条与输入框共存**（`web/src/pages/ChatPage.vue`）：提问条与 composer 放进 banner 的 `<template v-else>`，提问条单独 `v-if="pendingAsk"`；`pendingAsk` 改为返回最近一个 `status==='pending'` 的 ask 块。
2. **互斥校验提前到消费之前**（`src/http/server.js`）：请求同时带 `genuiAnswer` 与 `askAnswer` 时，在任何 `accept*` 之前回 400 `invalid_values`，两种交互都保持 pending。
3. **按 `record.kind` 隔离两种协议**（`src/agent/run-service.js`）：`resolveAskAnswer` 要求 `kind === 'ask-question'`，`resolveGenuiAnswer` 拒绝该 kind；跨协议提交回 400 且不改变记录状态。
4. **「其他」与选项互斥**：`AskQuestionPanel.toggle` 多选分支选中也清「其他」；`validateAskAnswers` 拒绝同一题 `selected` 与非空 `other` 同时出现。
5. **敏感词判据同源**：`shared/ask/questions.js` 直接复用 `shared/genui/fields.js` 的 `isSensitiveName`（含 camelCase 分支）。
6. **信封校验**：`shared/ask/questions.js` 新增 `validateAskInteraction`（`schemaVersion`/`interactionId`/`status` + `questions`），`events.js`、`transcript.js` 与前端守卫统一用它。
7. **失效提问正确展示**：`AskNote.vue` 把 `invalid` 块按失效只读展示并显示原因（`reason`/`invalidReason` 都认）；`chat.js` 的非法 ask 块补 `status: 'invalidated'`。
8. **管理台文案兑现提案**：`genui.enabled` / `genui.allow_users` 的名称与说明改为覆盖「表单 / 提问」的统一文案（设置 code、env、DB 值不变）；`AgentPanel.vue` 提示与 `docs/ask-user-question.md` 同步。
9. **测试补齐**：跨协议 kind 混淆、双 answer 字段同发、多选互斥、智能体白名单未勾选不注册、信封校验（含 transcript 与 events 路径）、前端渲染结构（源码断言，与 `genui-tool-picker.test.js` 同一手法）。

## Non-Goals
- 不改设置项 code（`genui.enabled` / `genui.allow_users` 保留，env 映射 `GENUI_*` 与 DB 存量兼容）。
- 不改 ap_kv 存储结构与 `ask`/`genui` 帧类型。
- 不引入前端测试框架（仓库没有）；前端行为用源码结构断言钉住回归。

## Impact
- Affected specs: `agent-question`
- Affected code: `shared/ask/questions.js`、`src/http/server.js`、`src/agent/run-service.js`、`src/agent/events.js`、`src/sessions/transcript.js`、`src/settings/store.js`、`web/src/pages/ChatPage.vue`、`web/src/modules/ask/{AskQuestionPanel,AskNote,guard,shared}.vue|js`、`web/src/stores/chat.js`、`web/src/modules/admin/SettingsPanel.vue`、`web/src/modules/panels/components/AgentPanel.vue`、`test/ask-user-question.test.js`、`test/genui-tool-picker.test.js`、`docs/ask-user-question.md`
