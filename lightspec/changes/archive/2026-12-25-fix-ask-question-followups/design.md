# 设计说明

## 1. 为什么双 answer 用例必须用合法值（Medium）
P1-2 的旧缺陷是：`server.js` 先 `acceptGenuiAnswer`（pending→submitted 不可逆）再因
`genuiAccepted` 判定互斥而抛 400。要让它成为**回归保护**，用例输入必须让旧实现
真的走到「消费成功」那一步：`genuiAnswer.values` 必须是能通过 `validateValues`
的合法值（`{ x: 'ok' }`，字段 `x` required）。修好后：新实现在任何 `accept*` 之前
就 400，两记录保持 pending；旧实现会把 `gi_both` 消费成 `submitted`，断言失败。

再补「一个合法 + 一个非法」组合（合法 genuiAnswer + 非法 askAnswer）：同样在
前置互斥处 400，两记录都不消费。

## 2. 为什么 `validateAskAnswers` 要显式拒绝类型不符（Low-1）
现在：
- `const selected = Array.isArray(entry.selected) ? entry.selected : []`
- `const other = ... ? '' : String(entry.other)`

这两行把「类型不对」悄悄变成「合法空值」，于是 `{ selected: 'A', other: 'B' }`
被归一化成 `{ selected: [], other: 'B' }` 放行——既违背互斥约定，也把客户端的
错误掩饰成成功。改为显式校验：
- `entry.selected !== undefined && !Array.isArray(entry.selected)` → 报 `selected 必须是数组`；
- `entry.other !== undefined && entry.other !== null && typeof entry.other !== 'string'` → 报 `other 必须是字符串`；
- 数组元素类型仍沿用现有 `selected.some(item => typeof item !== 'string')`。

## 3. 测试补齐（Low-2）
- 跨协议取消补 `genuiAnswer: { interactionId: 'aq_cross', cancelled: true }` → 400 且 `aq_cross` 保持 pending。
- `guard.js` 是纯函数（只 import `./shared.js`），node 直接 import 单测：
  `checkAskPayload` 完整信封 → ok；缺 interactionId / 版本不符 / status 未知 → `{ok:false, reason}`；
  `checkAskStatus` pending → `interactive: true`，未知 → `ok:false`。
- 管理台文案断言：`src/settings/store.js` 的 `genui.enabled`/`genui.allow_users`
  description 与 `SettingsPanel.vue` 两个标签都含「结构化交互」，旧文案「GenUI 结构化表单」消失。

## 4. 归档与 spec 文档（Low-3 / Low-4）
- 题目 id 受 `QUESTION_ID_RE`（小写字母开头、字母数字下划线）约束，camelCase 根本进不了
  敏感词校验；题目 id 的敏感词用例用合法的 `signing_key`（命中 `isSensitiveName` 的
  `_key` 分支），camelCase 归选项 label（`signingKey`/`publicKey`）。
- 归档 `tasks.md:27` 那句改写为与测试一致。
- `lightspec/specs/agent-question/spec.md` 的 Purpose 占位符换成一句真实摘要。
