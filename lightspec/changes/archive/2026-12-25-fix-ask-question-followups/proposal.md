# Change: 补强 ask_user_question 复审发现（测试有效性 + 答案类型校验 + 文档）

## Why
PR #65 复审（PR 评审）结论：P1 已清零、可放行，但发现 1 个 Medium + 4 个 Low：

- **Medium（测试无效）**：`test/ask-user-question.test.js` 的「双 answer 同发」用例给 `genuiAnswer` 传了 `values: {}`，而 `gi_both` 的字段 `x` 是必填——旧实现在 `validateValues` 阶段就会 400，根本走不到「先消费表单再报错」的旧缺陷。该用例在修复前后都能通过，不构成 P1-2 的回归保护。
- **Low-1（类型校验缺口）**：`validateAskAnswers` 把非数组 `selected` 静默归一化成 `[]`、`other` 非字符串被 `String()` 强转；`{ selected: "A", other: "B" }` 会被当成 `{ selected: [], other: "B" }` 通过并消费，服务端互斥兜底存在缺口。
- **Low-2（覆盖不完整）**：跨协议只测了 `askAnswer` 取消表单，没测 `genuiAnswer` 取消 `aq_` 提问；前端 `web/src/modules/ask/guard.js` 无直接单测；管理台 `genui.enabled`/`genui.allow_users` 新文案无自动化断言。
- **Low-3（归档描述与测试不一致）**：归档 `tasks.md:27` 写「signingKey 作题目 id、publicKey 作选项 label」，但题目 id 受 `QUESTION_ID_RE` 限制不能是 camelCase，实际测试只把两者都当成了选项 label。
- **Low-4（文档占位符）**：`lightspec/specs/agent-question/spec.md` 的 Purpose 仍是 `TBD - created by archiving change add-ask-user-question...`。

## What Changes
1. **双 answer 用例改为合法值**：`genuiAnswer.values = { x: 'ok' }`（旧实现会真的消费表单 → 断言 `pending` 失败；新实现 400 且两记录保持 pending），并补一条「一个合法 + 一个非法」的组合用例。
2. **`validateAskAnswers` 显式类型校验**：`selected` 必须是 `undefined` 或字符串数组、`other` 必须是字符串 / `undefined` / `null`，否则按题 id 写入 `fieldErrors` 并拒绝，不再静默归一化。
3. **补测试**：`genuiAnswer` 跨协议取消 `aq_`（400 且不消费）；`guard.js` 的 `checkAskPayload`/`checkAskStatus` 直接单测；管理台新文案断言（`src/settings/store.js` + `SettingsPanel.vue`）。
4. **敏感词测试补合法 id 用例**：`id: 'signing_key'`（snake_case 命中 `isSensitiveName`）；修正归档 `tasks.md:27` 描述与实际一致。
5. **补全 spec Purpose**：`lightspec/specs/agent-question/spec.md` 的 Purpose 写实。

## Non-Goals
- 不改运行时协议形状与错误码（类型不符仍是 400 `invalid_values` + `fieldErrors`）。
- 不重写归档的 proposal/design，只修正 `tasks.md:27` 那一句不实描述。

## Impact
- Affected specs: `agent-question`
- Affected code: `shared/ask/questions.js`、`test/ask-user-question.test.js`、`lightspec/specs/agent-question/spec.md`、`lightspec/changes/archive/2026-12-25-fix-ask-question-defects/tasks.md`
