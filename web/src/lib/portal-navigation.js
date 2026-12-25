// 按原文匹配，避免 URL 规范化后接受路径回退、额外查询参数或片段。
const supportedPath = /^\/os\/workOrder\/(?:abnormalReturn(?:\?businessNumber=AR[A-Za-z0-9_-]{1,62})?|laboratoryInspection|stockoutGoods)$/

function portalPath(href, origin) {
  if (!origin || !href?.startsWith(origin + '/')) return
  const path = href.slice(origin.length)
  if (supportedPath.test(path)) return path
}

// 只在当前内嵌文档保存握手结果。父窗口能接收的链接必须与它自己的来源一致。
export function installPortalNavigation(state, win = window) {
  const { embed, targetAgentId } = state
  if (!embed || !targetAgentId || win.parent === win) return
  const parent = win.parent
  let origin = ''

  function onReady(event) {
    if (!event.isTrusted || event.source !== parent || event.data?.type !== 'emxee.portal.ready.v1') return
    // MessageEvent.origin 是浏览器序列化后的源。排除不透明来源和非 HTTPS 页面。
    if (!event.origin.startsWith('https://')) return
    origin = event.origin
    state.portalAgentId = targetAgentId
  }

  function onClick(event) {
    if (!origin || !event.isTrusted || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return

    // 同时覆盖流式回答和历史会话。工具卡片、用户消息和作品预览不参与。
    const link = event.target.closest?.('[data-assistant-reply] a[href]')
    if (!link || link.hasAttribute('download')) return
    const path = portalPath(link.getAttribute('href'), origin)
    if (!path) return
    parent.postMessage({ type: 'emxee.portal.navigate.v1', path }, origin)
    event.preventDefault()
  }

  win.addEventListener('message', onReady)
  win.document.addEventListener('click', onClick)
  return () => {
    if (state.portalAgentId === targetAgentId) state.portalAgentId = null
    win.removeEventListener('message', onReady)
    win.document.removeEventListener('click', onClick)
  }
}
