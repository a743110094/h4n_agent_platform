export async function readMigration(file) {
  if (file.size > 16 * 1024 * 1024) throw Error('迁移包不能超过 16 MiB')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  const bundle = JSON.parse(text)
  if (!Array.isArray(bundle?.resources)) throw Error('迁移包缺少 resources 列表')
  return bundle
}

export function changeMapping(item, current, field, value) {
  if (field === 'action') return { action: value, target: value === 'create' ? item.name : '' }
  const mapping = current || { action: item.external ? 'reuse' : item.action, target: item.target }
  return { ...mapping, [field]: value }
}
