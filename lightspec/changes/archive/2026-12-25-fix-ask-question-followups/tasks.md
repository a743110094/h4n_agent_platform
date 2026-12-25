## 1. 共享契约（shared/ask/questions.js）
- [x] 1.1 `validateAskAnswers`：`entry.selected` 存在且不是数组 → `fieldErrors[id] = 'selected 必须是数组'`；`entry.other` 存在且不是字符串（含 null/undefined 之外的值）→ `fieldErrors[id] = 'other 必须是字符串'`；不再把类型不符归一化为空值。
- [x] 1.2 单元断言：`{ selected: 'A', other: 'B' }`、`{ selected: 'X' }`、`{ other: 123 }` 均 `ok:false` 且带该题 `fieldErrors`；合法输入行为不变。

## 2. 测试补强（test/ask-user-question.test.js）
- [x] 2.1 双 answer 用例改为合法 `genuiAnswer.values: { x: 'ok' }`（旧实现会消费表单 → `pending` 断言失败，真正保护 P1-2），并补「合法 genuiAnswer + 非法 askAnswer」组合：400 `invalid_values`、两记录保持 pending。
- [x] 2.2 跨协议取消补 `genuiAnswer: { interactionId: 'aq_cross', cancelled: true }` → 400 且 `aq_cross` 保持 pending。
- [x] 2.3 `guard.js` 直接单测：`checkAskPayload`（完整信封 ok / 缺 interactionId / 版本不符 / status 未知）与 `checkAskStatus`（pending interactive / 未知状态 invalidated）。
- [x] 2.4 管理台文案断言：`src/settings/store.js` 的 `genui.enabled`/`genui.allow_users` description 与 `SettingsPanel.vue` 两个标签含「结构化交互」，旧文案不再出现。
- [x] 2.5 敏感词补合法 id 用例：`id: 'signing_key'` → 拒绝（camelCase 继续用选项 label 测）。

## 3. 文档（归档 + spec）
- [x] 3.1 修正归档 `lightspec/changes/archive/2026-12-25-fix-ask-question-defects/tasks.md:27` 的描述：`signingKey`/`publicKey` 作选项 label，题目 id 用合法 `signing_key`。
- [x] 3.2 补全 `lightspec/specs/agent-question/spec.md` 的 Purpose（替换 TBD 占位符）。

## 4. 验证
- [x] 4.1 `node --test test/ask-user-question.test.js test/genui.test.js test/genui-tool-picker.test.js` 全绿；全量 `node --test` 全绿。
- [x] 4.2 `npx eslint .`、`npm --prefix web run build`、`npx lightspec validate fix-ask-question-followups --strict --no-interactive` 全绿。
- [x] 4.3 `lightspec archive` → PR 到 develop → CI 绿后 squash 合并 → 删除源分支。
