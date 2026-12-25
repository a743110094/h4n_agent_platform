import { readWelcomeDesign } from '../../../shared/welcome-design.js'

const portalWelcome = {
  icon: 'sparkle',
  title: '今天想查什么？',
  subtitle: '选一张卡片，把问题填到输入框里。你可以修改后再发送。',
  cards: [
    {
      icon: 'tasks', label: '我的待办', description: '查看待处理的审批和当前节点',
      prompt: '帮我查询当前待处理的审批，列出总数和前 5 条的单号、类型及当前节点。',
    },
    {
      icon: 'file', label: '我发起的单据', description: '跟进本月发起的单据和审批进度',
      prompt: '帮我查询本月我发起的单据，列出总数和前 5 条的单号、状态及审批进度。',
    },
    {
      icon: 'folder', label: '打开业务模块', description: '获取有权限访问的中台页面链接',
      prompt: '请列出异常销退、内部实验室、缺货工单处理中我有权限访问的模块，分别给出可点击的页面链接。',
    },
  ],
}

export function chatWelcomeDesign(state, starter, newEmpty) {
  const custom = readWelcomeDesign(starter?.welcomeDesign)
  if (custom || starter?.starterPrompts?.length) return custom
  const { embed, targetAgentId, portalAgentId, agentId, targetStatus } = state
  if (!newEmpty || !embed || !targetAgentId || targetStatus !== 'available' ||
      portalAgentId !== targetAgentId || agentId !== targetAgentId) return null
  return portalWelcome
}
