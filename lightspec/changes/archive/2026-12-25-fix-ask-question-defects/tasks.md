## 1. 共享契约（shared/ask/questions.js）
- [x] 1.1 `isSensitiveLabel` 删除，直接 `import { isSensitiveName } from '../genui/fields.js'`（补 camelCase 判据：`signingKey`/`publicKey`/`encryptionKey` 与 GenUI 同判据）。
- [x] 1.2 新增 `validateAskInteraction(payload)`：校验信封（`schemaVersion === ASK_SCHEMA_VERSION`、`interactionId` 非空字符串、`status ∈ ASK_STATUSES`）+ 委托 `validateAskPayload` 校验 questions；返回 `{ok, questions, errors}`。
- [x] 1.3 `validateAskAnswers`：同一题 `selected` 非空且 `other` 非空 → `fieldErrors[id] = '「其他」与选项互斥，只能填一种'`。

## 2. 服务端协议隔离与互斥
- [x] 2.1 `src/agent/run-service.js` `resolveAskAnswer`：记录存在且归属校验之后，要求 `record.kind === 'ask-question'`，否则 `GenuiRejection('invalid_values', '该交互不是主动提问，不能用 askAnswer 作答')`。
- [x] 2.2 同文件 `resolveGenuiAnswer`：`record.kind === 'ask-question'` → `GenuiRejection('invalid_values', '该交互是主动提问，不能用 genuiAnswer 提交')`。
- [x] 2.3 `src/http/server.js`：`genuiAnswer` 与 `askAnswer` 同时存在时，在任何 `accept*` 调用之前抛 400 `invalid_values`「一轮只能提交一种结构化交互」；删除 ask 分支内已不可达的 `genuiAccepted` 检查。
- [x] 2.4 `src/agent/events.js` 与 `src/sessions/transcript.js`：`validateAskPayload(ask).ok` 改为 `validateAskInteraction(ask).ok`。

## 3. 前端
- [x] 3.1 `web/src/pages/ChatPage.vue`：提问条与 composer 移入 banner 的 `<template v-else>`，提问条单独 `v-if="pendingAsk"`，composer 不再带 `v-else`。
- [x] 3.2 同文件 `pendingAsk`：从新往旧扫描，返回第一个 `status === 'pending'` 的 ask 块（跳过非 pending 的），更新注释。
- [x] 3.3 `web/src/modules/ask/AskQuestionPanel.vue` `toggle`：清「其他」的逻辑移到多选/单选分支之外，选了选项就清文字（单选多选都生效）。
- [x] 3.4 `web/src/modules/ask/AskNote.vue`：`invalid` 块按 `invalidated` 渲染（不再回落 pending 文案）；原因展示 `reason || invalidReason`。
- [x] 3.5 `web/src/stores/chat.js` `case 'ask'` 两处非法降级块补 `status: 'invalidated'`。
- [x] 3.6 `web/src/modules/ask/guard.js` `checkAskPayload` 改用 `validateAskInteraction`；`shared.js` 转发新函数。
- [x] 3.7 管理台文案：`src/settings/store.js:83` 两条 description、`SettingsPanel.vue:87-88` 两个标签改为「Agent 结构化交互（表单 / 提问）」系；`AgentPanel.vue:297` 提示里的旧设置名同步；`docs/ask-user-question.md`「怎么开」同步。

## 4. 测试（test/ask-user-question.test.js 等）
- [x] 4.1 跨协议：`genuiAnswer` 消费 `aq_` 提问、`askAnswer` 作答/取消 `gi_` 表单 → 400 且记录保持 pending（直接 `genuiStore.create` 造两种记录）。
- [x] 4.2 双 answer 同发：`genuiAnswer` + `askAnswer` → 400 `invalid_values`，两个记录都保持 pending。
- [x] 4.3 多选「其他」与选项同填 → 400 且 `fieldErrors` 有该题、记录保持 pending。
- [x] 4.4 智能体白名单：`agents` 桩 + `config.agents.enabled`，`agent.tools` 不含 `ask_user_question` → 不注册（无 ask 帧、提示段无「主动提问」）；含 → 正常出 ask 帧。
- [x] 4.5 信封：`validateAskInteraction` 单元断言（缺 interactionId / 版本错 / status 未知 / 合法）；`toClientFrames` 对缺信封 details 不 emit `ask`；`parseTranscript` 对缺信封 details 不挂 `call.ask`。
- [x] 4.6 敏感词：`signingKey`/`publicKey` 作选项 label（camelCase）、`signing_key` 作题目 id（snake_case 合法格式）→ 拒绝。
- [x] 4.7 前端源码断言：`ChatPage.vue` 提问条/composer 共存结构、`pendingAsk` 只认 pending；`AskNote.vue` 失效展示；`AskQuestionPanel.vue` toggle 清「其他」对多选也生效。
- [x] 4.8 `test/genui-tool-picker.test.js:46` 的 `/GenUI 结构化表单/` 断言随文案更新。

## 5. 验证
- [x] 5.1 `node --test test/ask-user-question.test.js test/genui.test.js test/genui-tool-picker.test.js` 全绿。
- [x] 5.2 全量 `node --test`、`npx eslint .`、`npm --prefix web run build`、`npx lightspec validate fix-ask-question-defects --strict --no-interactive` 全绿。
- [x] 5.3 `lightspec archive` → PR 到 develop → CI 绿后 squash 合并 → 删除源分支。
