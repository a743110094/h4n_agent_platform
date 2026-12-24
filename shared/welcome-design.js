// Shared by the editor and the API. Only these plain-text fields may be published.
export const welcomeIcons = Object.freeze({
  sparkle: '星光', tasks: '待办', chart: '统计', file: '文档',
  search: '查询', clock: '时间', book: '书本', folder: '文件夹',
})
export const welcomeLimits = Object.freeze({
  title: 200, subtitle: 240, cards: 5, label: 32, description: 120, prompt: 1000,
})

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Error('欢迎页配置包含无效字段')
  }
}

function text(value, field, name, required = true) {
  if (!required && value === undefined) return ''
  if (typeof value !== 'string' || (required && !value.trim())) throw new Error('请填写' + name)
  const max = welcomeLimits[field]
  if (Array.from(value).length > max) throw new Error(name + '最多 ' + max + ' 字')
  return value.trim()
}

function icon(value) {
  if (typeof value !== 'string' || !Object.hasOwn(welcomeIcons, value)) throw new Error('请选择内置图标')
  return value
}

// PATCH without welcomeDesign is handled by the store. Only null explicitly disables it.
export function validateWelcomeDesign(value) {
  if (value === null) return null
  fields(value, ['title', 'subtitle', 'icon', 'cards'])
  if (!Array.isArray(value.cards) || value.cards.length > welcomeLimits.cards) {
    throw new Error('欢迎页最多添加 5 张卡片')
  }
  return {
    icon: icon(value.icon),
    title: text(value.title, 'title', '欢迎标题'),
    subtitle: text(value.subtitle, 'subtitle', '欢迎说明', false),
    cards: Array.from(value.cards, (card, index) => {
      fields(card, ['icon', 'label', 'description', 'prompt'])
      const prefix = '第 ' + (index + 1) + ' 张卡片的'
      return {
        icon: icon(card.icon),
        label: text(card.label, 'label', prefix + '标题'),
        description: text(card.description, 'description', prefix + '说明', false),
        prompt: text(card.prompt, 'prompt', prefix + '实际提问'),
      }
    }),
  }
}

// Malformed snapshots must neither break the market nor pass unknown fields through.
export function readWelcomeDesign(value) {
  if (value == null) return null
  try { return validateWelcomeDesign(value) } catch { return null }
}
