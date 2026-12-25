import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

/**
 * 移动端会话抽屉的焦点、滚动锁与键盘约束。
 *
 * 单独抽出来是为了让应用外壳和行为测试使用同一份实现：抽屉关闭按钮、
 * 遮罩、Esc 与路由切换都必须回到同一个触发按钮，不能各写一套。
 */
export function useMobileSidebar(state) {
  const sidebarRef = ref(null)
  const mobileNavButton = ref(null)
  let previousOverflow = null

  watch(() => state.mobileSidebarOpen, (open) => {
    if (open) {
      if (previousOverflow === null) previousOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    } else if (previousOverflow !== null) {
      document.body.style.overflow = previousOverflow
      previousOverflow = null
    }
  })

  async function openMobileSidebar() {
    state.mobileSidebarOpen = true
    await nextTick()
    sidebarRef.value?.focusInitial()
  }

  async function closeMobileSidebar(restoreFocus = true) {
    if (!state.mobileSidebarOpen) return
    state.mobileSidebarOpen = false
    if (!restoreFocus) return
    await nextTick()
    mobileNavButton.value?.focus()
  }

  function trapMobileSidebarFocus(event) {
    const root = sidebarRef.value?.$el
    if (!root) return
    const selector = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
    const focusable = [...root.querySelectorAll(selector)].filter(node =>
      node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden',
    )
    if (!focusable.length) {
      event.preventDefault()
      sidebarRef.value?.focusInitial()
      return
    }
    const first = focusable[0], last = focusable.at(-1)
    if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
      event.preventDefault()
      first.focus()
    }
  }

  function onKeydown(event) {
    if (event.key === 'Tab' && state.mobileSidebarOpen) {
      trapMobileSidebarFocus(event)
      return true
    }
    if (event.key === 'Escape' && state.mobileSidebarOpen) {
      closeMobileSidebar()
      return true
    }
    return false
  }

  onBeforeUnmount(() => {
    if (previousOverflow !== null) document.body.style.overflow = previousOverflow
  })

  return {
    sidebarRef,
    mobileNavButton,
    openMobileSidebar,
    closeMobileSidebar,
    onKeydown,
  }
}
