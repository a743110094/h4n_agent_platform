/**
 * GenUI 开关与灰度：配置来自系统设置 genui.enabled / genui.allow_users。
 * 三个地方共用这一个判据（run-service 注册工具 / server 接提交 / 历史 overlay），
 * 分开写必然漂移。
 */
export function genuiEnabledFor(config, username) {
  const flag = config?.genui
  if (!flag?.enabled) return false
  const allow = Array.isArray(flag.allowUsers) ? flag.allowUsers : []
  if (!allow.length) return true
  return allow.includes(String(username || ''))
}
