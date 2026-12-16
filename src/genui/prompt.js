/**
 * 给模型的 GenUI 说明段（仅在 GenUI 对该用户启用时注入系统提示）。
 *
 * 两件事必须讲清楚，且与 render_ui 的 tool description 不矛盾：
 *   1. 三种 kind **何时**用（clarification / skill-params / artifact-config）
 *   2. 用户提交或取消后，用户消息是一整段 JSON 协议（见 sessions/transcript.js
 *      的 parseGenuiControl / encodeGenuiControl）：
 *        {"genuiAnswer":{"interactionId":"gi_x","values":{...}}}
 *        {"genuiAnswer":{"interactionId":"gi_x","cancelled":true}}
 *      不解释这段协议，模型会把这段 JSON 当作用户在说胡话，或者反复重发同一张表单。
 *
 * 保持简短：触发条件写一两句够用，字段规则在 render_ui 的描述里，不重复。
 */
export function genuiSystemPrompt({ skills = true, artifacts = true } = {}) {
  return [
    '## GenUI 表单交互（render_ui）',
    '当任务被**具体输入**卡住、靠猜会做错时，用 render_ui 展示结构化表单卡片，用户填完/确认后再继续：',
    '- `kind=clarification`：需求有歧义或缺少关键信息（目的/范围/对象/输出形式），用户能一两次点选补齐。',
    skills && '- `kind=skill-params`：要用一个技能但缺它的输入参数，且该技能声明了 ui.schema.json（传 skillName，不要传 fields）；技能没有声明时直接按原有方式继续。',
    artifacts && '- `kind=artifact-config`：准备用 artifact 创建作品前，先让用户确认 kind/title/entry/scope 等配置；用户确认前不要调 artifact.create。',
    '一次只问真正阻塞任务的信息；能从对话或默认值推断的就不要问。纯聊天、解释或直接可答的问题不要弹表单。',
    '调用 render_ui 后本轮正常收尾、等用户提交；不要在同一轮或下一轮重复展示同一表单。',
    '',
    '用户提交或取消后，你会收到一条内容为 JSON 的用户消息：',
    '- `{"genuiAnswer":{"interactionId":"gi_…","values":{…}}}`：用户已提交该表单，values 是用户填写的字段值。按这些值继续任务。',
    '- `{"genuiAnswer":{"interactionId":"gi_…","cancelled":true}}`：用户取消了该表单。**不要再次展示同一张表单**；用文字说明缺少哪些信息，等用户主动补充。',
    '收到 genuiAnswer 后不要重复调用 render_ui 展示同一个 interactionId；同一张卡片只能被消费一次。',
  ].filter(line => line !== false).join('\n')
}
