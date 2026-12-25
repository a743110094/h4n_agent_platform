# 设计说明

## 1. 互斥校验必须在消费之前（P1-2）
`/v1/chat/stream` 的两个答案分支都遵循「校验 → 原子消费 → 编码成下一轮用户消息」。
原实现先 `acceptGenuiAnswer`（消费不可逆：pending→submitted）再检查 `genuiAccepted`
抛 400，且该 throw 在回滚 try/catch 之外，表单答案被吞。修复是把「两种答案同发」
的判定提到任何 `accept*` 调用之前——此时两个交互都还是 pending，400 之后用户改掉
重交即可。`accept*` 内部的 `GenuiRejection` 映射与回滚语义不变。

## 2. 按 `record.kind` 隔离协议（P1-3）
ask 与 genui 共用 ap_kv 同一 collection 是刻意的（原子消费、跨用户隔离、跨副本一致
都复用），但「按哪种形状校验答案」必须由记录自己声明：
- `resolveAskAnswer`：`record.kind !== 'ask-question'` → 400 `invalid_values`；
- `resolveGenuiAnswer`：`record.kind === 'ask-question'` → 400 `invalid_values`。

判据放在「存在/归属」之后、「pending 状态」之前——这样无论记录处于什么状态，
跨协议提交得到的都是同一条明确错误，而不是被 `validateValues(undefined, {})`
这种「空校验通过」的巧合放行。`cancelled:true` 的跨协议跳过也由同一判据挡住
（它在 cancelled 处理之前）。

## 3. 信封校验单独一个函数（P2-6）
模型入参只有 `questions`（工具自己拼信封），而 SSE 帧 / transcript details /
历史 overlay 里的都是**完整交互对象**。所以：
- `validateAskPayload(payload)` 维持只校验 `questions`（工具入参用）；
- 新增 `validateAskInteraction(payload)`：信封（`schemaVersion` 当前版本、
  `interactionId` 非空、`status` ∈ `ASK_STATUSES`）+ 委托 `validateAskPayload`。

`events.js`、`transcript.js`、前端 `guard.js` 三处统一改用后者，规则一份。
前端 `checkAskStatus` 保留（它还产出 `interactive` 标志）。

## 4. 提问条与输入框的渲染结构（P1-1 / P2-8）
模板结构变成：banner 与「提问条 + composer」互斥两组——

```html
<div v-if="targetUnavailable()" class="banner">…</div>
<template v-else>
  <AskQuestionPanel v-if="pendingAsk" :block="pendingAsk" />
  <ChatComposer … />
</template>
```

提问条在 composer 正上方、两者同时存在；`pendingAsk` 从「找最近一个 ask 块，
非 pending 就返回 null」改为「从新往旧找第一个 `status==='pending'` 的 ask 块」，
刷新前未答完的旧提问不会被一条已提交的新提问盖住入口。

## 5. 失效展示与「其他」互斥
- `AskNote` 先看 `block.invalid`（SSE 守卫降级块没有 `status`），显式按
  `invalidated` 渲染，原因字段 `reason`（实时降级）与 `invalidReason`
  （提交后被置失效）都认；`chat.js` 的非法块顺手补 `status:'invalidated'` 保持形状一致。
- 「其他」与选项互斥由客户端渲染保证（填文字清选择、选选项清文字——单选多选都清），
  服务端 `validateAskAnswers` 作为兜底拒绝两者同填，返回按题 id 的 `fieldErrors`。

## 6. 敏感词判据同源（P2-5）
`shared/ask/questions.js` 的本地正则删除，直接 `import { isSensitiveName }`
自 `shared/genui/fields.js`。同名同仓库同一条红线，camelCase 形式
（`signingKey`/`publicKey`/`encryptionKey`）自动与 GenUI 字段名同判据。

## 7. 管理台文案（P2-9）
只改展示文案（`src/settings/store.js` 的 description、`SettingsPanel.vue` 的标签、
`AgentPanel.vue` 提示、`docs/ask-user-question.md`）：设置 code、env 变量、
DB 存量值、spec 对 `genui.enabled` 的描述都不动——改名是破坏面远大于收益的
假整改。
