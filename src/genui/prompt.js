/**
 * 给模型的 GenUI 说明段（仅在 GenUI 对该用户启用时注入系统提示）。
 *
 * 用户提交/取消会以**整条消息是一段 JSON** 的形式成为用户消息（见
 * sessions/transcript.js 的 parseGenuiControl / encodeGenuiControl）：
 *   {"genuiAnswer":{"interactionId":"gi_x","values":{...}}}
 *   {"genuiAnswer":{"interactionId":"gi_x","cancelled":true}}
 * 不解释这段协议，模型会把这段 JSON 当作用户在说胡话，或者反复重新发同一张表单。
 */
export function genuiSystemPrompt() {
  return [
    '## GenUI 表单交互（render_ui）',
    '你可以用 render_ui 工具在对话里展示结构化表单卡片。用户提交后，你会收到一条内容为 JSON 的用户消息：',
    '- `{"genuiAnswer":{"interactionId":"gi_…","values":{…}}}`：用户已提交该表单，values 是用户填写的字段值。按这些值继续任务。',
    '- `{"genuiAnswer":{"interactionId":"gi_…","cancelled":true}}`：用户取消了该表单。**不要再次展示同一张表单**；用文字说明缺少哪些信息，等用户主动补充。',
    '收到 genuiAnswer 后不要重复调用 render_ui 展示同一个 interactionId；同一张卡片只能被消费一次。',
  ].join('\n')
}
