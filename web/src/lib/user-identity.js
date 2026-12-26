/**
 * 用户身份组件的纯展示投影。
 *
 * displayName 只能来自服务端摘要。这里刻意不读取 nickname、fullName、email 或
 * username 来拼名字，避免各页面重新长出不同的回退规则。
 */
export function userIdentityView(user, fallback = '未命名用户') {
  const displayName = user?.displayName || fallback
  return {
    displayName,
    id: user?.id || user?.username || '',
    avatarUrl: user?.avatarUrl || '',
    initial: Array.from(displayName.trim())[0] || '',
  }
}
