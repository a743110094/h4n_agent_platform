import { cleanServerEntry, MASK } from './validate.js'

const fields = new Set(['code', 'name', 'description', 'exposure', 'timeoutSeconds', 'toolExposure', 'headerNames'])

export function connectorData(code, entry) {
  const data = { code, name: entry.name, headerNames: Object.keys(entry.headers ?? {}).sort() }
  for (const key of ['description', 'exposure', 'toolExposure']) {
    if (entry[key] != null) data[key] = entry[key]
  }
  if (entry.timeout != null) data.timeoutSeconds = entry.timeout
  return data
}

export function validateConnector(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('连接器 data 必须是对象')
  for (const key of Object.keys(data)) {
    if (!fields.has(key)) throw new Error(`连接器未知字段：${key}`)
  }
  const { code, name, headerNames, timeoutSeconds, ...config } = data
  if (typeof code !== 'string' || !/^[a-z0-9_]{1,40}$/.test(code)) throw new Error('连接器 code 不合法')
  if (typeof name !== 'string' || !name.trim() || /[\x00-\x1f\x7f]/.test(name)) throw new Error('连接器 name 不合法')
  if (!Array.isArray(headerNames) || headerNames.some(key => typeof key !== 'string') || new Set(headerNames).size !== headerNames.length) {
    throw new Error('连接器 headerNames 必须是不重复的请求头名称列表')
  }
  // Schema validation only; the store validates the real endpoint against target grants.
  const url = 'https://schema.invalid/'
  const headers = Object.fromEntries(headerNames.map(key => [key, MASK]))
  cleanServerEntry(code, { ...config, timeout: timeoutSeconds, headers, url }, { allowedUrls: [url] })
  return { ...config, timeout: timeoutSeconds }
}
