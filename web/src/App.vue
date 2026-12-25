<script setup>
/**
 * 外壳。**这里只做一件事：决定现在显示哪一页，以及页外面常驻着什么。**
 *
 * 页在 `pages/`，与 `lib/route.js` 里那几条地址一一对应；页里用到的零件在
 * `modules/<领域>/`。这个文件不该出现任何"某一页内部怎么排"的逻辑 ——
 * 它一长，就会变成那种谁都要改、谁都不敢改的文件。
 *
 * 三层外壳，从外到内：
 *   访客（分享页 / 未登录的市场页）→ 登录框 → 管理台（整窗口）→ 侧栏 + 正文 + 抽屉
 */
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { installPortalNavigation } from '@/lib/portal-navigation.js'
import AppIcon from '@/components/AppIcon.vue'
import { platformName } from '@/lib/platform.js'

// 页面：与 lib/route.js 里那几条地址一一对应
import AdminPage from '@/pages/AdminPage.vue'
import ArtifactsPage from '@/pages/ArtifactsPage.vue'
import ChatPage from '@/pages/ChatPage.vue'
import ConnectorsPage from '@/pages/ConnectorsPage.vue'
import CronPage from '@/pages/CronPage.vue'
import MarketPage from '@/pages/MarketPage.vue'
import MemoryPage from '@/pages/MemoryPage.vue'
import SkillsPage from '@/pages/SkillsPage.vue'
import SharePage from '@/pages/SharePage.vue'
// 外壳上常驻的那几件：侧栏、抽屉、盖在最上面的登录框与灯箱
import AppSidebar from '@/modules/sessions/components/AppSidebar.vue'
import ProjectPanel from '@/modules/sessions/components/ProjectPanel.vue'
import LoginOverlay from '@/modules/account/components/LoginOverlay.vue'
import AccountPanel from '@/modules/account/components/AccountPanel.vue'
import ArtifactPanel from '@/modules/artifacts/components/ArtifactPanel.vue'
import DebugPanel from '@/modules/panels/components/DebugPanel.vue'
import AgentsPage from '@/pages/AgentsPage.vue'
import AppDialog from '@/components/AppDialog.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'
import {
  authUnknown, boot, closeAdmin, closeArtifactDetail, closeLibrary, closeMarket, closeWizard,
  hasStoredIdentity, saveDraft, state, stop,
} from '@/stores/app.js'
import { dialog } from '@/lib/dialog.js'
import { parsePath } from '@/lib/route.js'

/**
 * 首屏落在哪条地址上。**只在这里判一次**：之后的来回导航由 store 里那套
 * 地址↔状态的同步接手（见 stores/app.js 的「地址栏」一节），这里要的只是
 * "这一次要不要走应用外壳"。
 *
 * 应用外壳里画哪一页则不看这个 `route`，看 `state.view` —— 它在挂载之前就已经
 * 按同一条地址填好了（见 stores/app.js:initRoute），所以第一帧就是对的那一页。
 */
const route = parsePath()
const connectorPreview = import.meta.env.DEV && route.name === 'connectors' &&
  new URLSearchParams(location.search).get('preview') === '1'
if (connectorPreview) {
  state.view = 'connectors'
  state.needLogin = false
}

/**
 * 还答不上"要不要先登录"的那一小段（只有第一次访问会遇到，见 authUnknown）。
 *
 * 这时候画什么都是在赌：画应用外壳，是赌他已登录；画登录框，是赌他没有。
 * 赌输的那一下就是用户看到的"先闪一下聊天页再跳登录"。所以干脆什么都不画 ——
 * 等 healthz 那一个请求回来，通常一帧都不到。
 */
const booting = computed(() => authUnknown())

/**
 * 访客外壳：分享页，以及**没有身份痕迹时**的市场页。
 *
 * 关键在于这时候**不调 boot()** —— 那一串接口（会话、模型、技能、记忆）
 * 对没有账号的访客全是 401，sso 模式下还会把他直接甩去登录页。
 * 而这两页存在的全部意义，就是不需要账号也能看。
 *
 * 反过来，自己人打开 `/market` 走的是完整外壳（同一个地址、同一份数据，多一条侧栏），
 * 于是应用里点进市场和把这条链接发给别人，说的是同一件事。分不清是谁时按访客算，
 * 理由见 hasStoredIdentity。
 */
const visitor = route.name === 'share' || (route.name === 'market' && !hasStoredIdentity())
const embed = state.embed
const sidebarRef = ref(null)
const mobileNavButton = ref(null)
let mobilePreviousOverflow = null

// 移动端抽屉只在当前上下文内有效：换会话、切项目、打开抽屉或切换页面后都应收起。
watch(
  [() => state.view, () => state.activeKey, () => state.projectId, () => state.panel],
  async () => {
    if (!state.mobileSidebarOpen) return
    state.mobileSidebarOpen = false
    await nextTick()
    mobileNavButton.value?.focus()
  },
)

// 覆盖层打开时锁住背景滚动，关闭后恢复原来的 inline 值。
watch(() => state.mobileSidebarOpen, (open) => {
  if (open) {
    if (mobilePreviousOverflow === null) mobilePreviousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else if (mobilePreviousOverflow !== null) {
    document.body.style.overflow = mobilePreviousOverflow
    mobilePreviousOverflow = null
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

const desktopViewport = window.matchMedia('(min-width: 1009px)')
function onViewportModeChange(event) {
  if (event.matches) closeMobileSidebar(false)
}

onMounted(() => {
  if (!visitor && !connectorPreview) boot()
})

/**
 * Esc 是全局的：手已经在键盘上了，不该逼人去够那个按钮。
 * 优先级是「关面板 → 停止本轮」—— 面板开着时 Esc 关面板，是所有界面的共同预期。
 */
function onKeydown(event) {
  // 询问框自己处理 Tab/Esc（要兑现那个 Promise），不能抢在它前面操作抽屉。
  if (dialog.open) return
  if (event.key === 'Tab' && state.mobileSidebarOpen) {
    trapMobileSidebarFocus(event)
    return
  }
  if (event.key !== 'Escape') return
  if (state.mobileSidebarOpen) { closeMobileSidebar(); return }
  if (state.wizardOpen) { closeWizard(); return }
  if (state.lightbox) { state.lightbox = ''; return }
  if (state.panel) { state.panel = ''; return }
  // 作品库里逐层退：详情 → 列表 → 对话。一步退到底会让人丢掉刚翻到的位置
  if (state.view === 'artifacts') {
    if (state.artifactDetail) closeArtifactDetail()
    else closeLibrary()
    return
  }
  if (state.view === 'market') { closeMarket(); return }
  if (state.view === 'admin') { closeAdmin(); return }
  if (state.view === 'chat' && state.live) stop()
}

// 关标签页之前把草稿收好。刷新一下就丢半屏字是最没道理的一种丢失。
function onBeforeUnload() {
  saveDraft()
}

let stopPortalNavigation
onMounted(() => {
  desktopViewport.addEventListener('change', onViewportModeChange)
  if (visitor || connectorPreview) return
  stopPortalNavigation = installPortalNavigation(state)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('beforeunload', onBeforeUnload)
})
onBeforeUnmount(() => {
  if (mobilePreviousOverflow !== null) document.body.style.overflow = mobilePreviousOverflow
  desktopViewport.removeEventListener('change', onViewportModeChange)
  stopPortalNavigation?.()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('beforeunload', onBeforeUnload)
})
</script>

<template>
  <!--
    公开页排在最前面，连登录框都不参与：访客没有账号，
    给他弹一个登录框等于告诉他"你不配看这份别人分享给你的东西"。
  -->
  <SharePage v-if="route.name === 'share'" :token="route.token" />
  <MarketPage v-else-if="visitor" standalone />

  <!-- 还不知道该画应用还是画登录框。空一帧，别猜（见上面的 booting） -->
  <div v-else-if="!connectorPreview && booting" class="booting" />

  <LoginOverlay v-else-if="state.needLogin && !embed" />

  <!--
    ── 管理台是整个窗口，不是正文区里的一块 ──────────────────────────────
    它和下面那套外壳并列，**不带会话列表**。
    理由是这一页的活与对话无关：看的是一张要横向比较的表（用户名、角色、几列数字、
    一排操作按钮），而会话列表在旁边占着 260px，只是把每一行挤窄。
    别的视图（作品库、市场）留着侧栏是有道理的 —— 那两处经常"看一眼就跳回某条对话"；
    管人和对账不是那种来回切的活，进来就是要专心看完。

    AppDialog 必须跟着挂：禁用账号、改角色都要先问一次，而问的那个框在这一层。
  -->
  <div v-else-if="state.view === 'admin'" class="layout">
    <AdminPage />
    <AppDialog />
  </div>

  <div v-else class="layout" :class="{ 'sidebar-collapsed': state.sidebarCollapsed, 'mobile-sidebar-open': state.mobileSidebarOpen, embed }">
    <button
      v-if="!embed && state.mobileSidebarOpen"
      type="button"
      class="nav-backdrop"
      tabindex="-1"
      aria-label="关闭会话列表"
      @click="closeMobileSidebar()"
    />
    <AppSidebar v-if="!embed" ref="sidebarRef" :inert="connectorPreview" @request-close="closeMobileSidebar()" />

    <div class="workspace" :inert="state.mobileSidebarOpen">
      <header v-if="!embed" class="mobile-bar">
        <button
          ref="mobileNavButton"
          type="button"
          class="mobile-nav-btn"
          aria-label="打开会话列表"
          aria-controls="app-sidebar"
          :aria-expanded="state.mobileSidebarOpen"
          @click="openMobileSidebar"
        >
          <AppIcon name="panel-open" :size="17" />
          <span>会话</span>
        </button>
        <span class="mobile-platform">{{ platformName }}</span>
      </header>

      <!--
        作品库**替换**主区域而不是盖在上面：它是与对话并列的一个去处，
        不是对话的一个弹层。会话列表留着，方便从库里跳回某条对话。
      -->
      <ArtifactsPage v-if="state.view === 'artifacts'" />
      <MarketPage v-else-if="state.view === 'market'" />
      <ConnectorsPage v-else-if="state.view === 'connectors'" :key="`${state.account?.username}:${state.account?.role}`" :standalone-preview="connectorPreview" />
      <MemoryPage v-else-if="state.view === 'memory'" />
      <CronPage v-else-if="state.view === 'cron'" />
      <SkillsPage v-else-if="state.view === 'skills'" />
      <AgentsPage v-else-if="state.view === 'agents'" />
      <ChatPage v-else />
    </div>

    <ProjectPanel v-if="!embed && state.panel === 'project'" />
    <AccountPanel v-else-if="!embed && state.panel === 'account'" />
    <ArtifactPanel v-else-if="!embed && state.panel === 'artifact'" />
    <DebugPanel v-else-if="!embed && state.panel === 'debug'" />

    <ImageLightbox v-if="state.lightbox" :src="state.lightbox" @close="state.lightbox = ''" />
    <!-- 全局只挂一个：同一时刻只可能有一个问题在问 -->
    <AppDialog />
  </div>
</template>

<style scoped>
/* 底色而不是转圈：这一段短到画个 spinner 只会闪一下，那比空着更刺眼 */
.booting {
  height: 100vh;
  height: 100dvh;
  background: var(--background);
}

.layout {
  display: flex;
  position: relative;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--background);
}

.workspace {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.workspace > main {
  flex: 1;
  min-height: 0;
}

.mobile-bar,
.nav-backdrop {
  display: none;
}

@media (max-width: 1008px) {
  .mobile-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 0 0 calc(46px + env(safe-area-inset-top));
    min-width: 0;
    padding:
      env(safe-area-inset-top)
      max(10px, env(safe-area-inset-right))
      0
      max(10px, env(safe-area-inset-left));
    border-bottom: 1px solid var(--border);
    background: var(--background);
  }
  .mobile-nav-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--background);
    color: var(--foreground);
    font-size: 13px;
    cursor: pointer;
  }
  .mobile-platform {
    min-width: 0;
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: 13px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 75;
    padding: 0;
    border: 0;
    background: rgb(0 0 0 / 0.48);
  }
}
</style>
