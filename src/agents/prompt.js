/**
 * agent 的系统提示段落、技能与工具白名单过滤。
 *
 * 放在 store 之外：stores 只管存取，而"这段话怎么进提示"和"白名单怎么收窄"
 * 是装配期的事 —— 与 projects/store.js 里那个 projectPrompt 是同一个分层理由。
 */

/**
 * agent 角色说明进系统提示。
 *
 * 排在最前面（早于项目与记忆）：它是这一轮的"你是谁"，
 * 后面那些都是背景。反过来排的话，一段写得很具体的项目指令
 * 很容易把刚说完的角色盖掉。
 */
export function agentSystemPrompt(agent) {
  if (!agent?.systemPrompt) return ''
  return [
    `## 当前 agent：${agent.name}（v${agent.version}）`,
    '',
    ...(agent.description ? [agent.description, ''] : []),
    '以下是你的身份与工作方式，优先级高于通用助手身份描述，本轮每一句回答都必须遵守：',
    '用户问“你是谁”或询问身份时，只能按下方角色介绍自己，不得自称底层模型、模型厂商或通用编程助手。',
    '',
    agent.systemPrompt,
  ].join('\n')
}

/**
 * 按 agent 的技能白名单收窄。空数组 = 一个技能都不带（这是**明确的选择**，
 * 不是"没配置"），所以不能用 `agent.skills?.length ? filter : all` 那种写法。
 */
export function selectAgentSkills(skills, agent) {
  if (!agent) return skills
  const allow = new Set(agent.skills || [])
  return skills.filter((skill) => allow.has(skill.name))
}

/**
 * 按 agent 的工具白名单收窄。
 *
 * 只能**收窄**，不能放权：这里只在已经装配好的工具集上过滤，不给它任何
 * 它本来没有的东西（能力闸门在 src/tools/index.js，白名单越不过去）。
 *
 * 注意它收的是**AP 插件工具**。沙盒版的 bash / read / write / edit 是在
 * runTurn 里另加的，不经过这里 —— 想要“连 bash 也不给”得在那边加钩子。
 */
export function selectAgentTools(tools, agent) {
  if (!agent) return tools
  const allow = new Set(agent.tools || [])
  return tools.filter((tool) => allow.has(tool.name))
}
