<script setup>
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import BrandMark from '@/components/BrandMark.vue'
import MenuIcon from '@/components/MenuIcon.vue'
import UserIdentity from '@/components/UserIdentity.vue'
import { platformName } from '@/lib/platform.js'
import SessionRow from './SessionRow.vue'
import {
  createProject, deleteSession, getDevUsername, identityName, logout,
  openSession, patchSession, loadMoreSessions, renameSession, scheduleSearch, setDevUsername,
  startNewSession, state, switchProject,
  toggleTheme, togglePanel, isAdmin,
  openMenuItem, menuBadge, isMenuActive,
} from '@/stores/app.js'
import { askConfirm, askText } from '@/lib/dialog.js'

/** 置顶的单独成组：它们是用户手动钉上去的，混在时间序里就等于没钉 */
const pinned = computed(() => state.sessions.filter((s) => s.pinned))
const others = computed(() => state.sessions.filter((s) => !s.pinned))

const devMode = computed(() => state.health?.authMode === 'dev')
const passwordMode = computed(() => state.health?.authMode === 'password')
const closeButton = ref(null)
const emit = defineEmits(['request-close'])

defineExpose({ focusInitial: () => closeButton.value?.focus() })

function closeSidebar() {
  if (window.matchMedia('(max-width: 1008px)').matches) emit('request-close')
  else state.sidebarCollapsed = true
}

async function onProjectChange(event) {
  const value = event.target.value
  if (value === '__new__') {
    // 选完就把下拉框拨回原位：新建可能被取消，而下拉框停在「＋ 新建项目…」上
    // 会让人以为当前正处在一个叫这个名字的项目里
    event.target.value = state.projectId
    const name = await askText({
      title: '新建项目',
      message: '项目是一组对话 + 一份长期指令 + 一份项目记忆。建好之后，这个项目下的每轮对话都会带上它们。',
      label: '项目名称',
      placeholder: '例如：结算中台',
      confirmText: '创建',
    })
    if (!name) return
    const project = await createProject(name)
    if (project) togglePanel('project')
    return
  }
  switchProject(value)
}

async function onRowAction(action, session) {
  const key = session.sessionKey
  if (action === 'delete') {
    const ok = await askConfirm({
      title: '删除会话',
      message: `「${session.title || key}」的全部消息都会被删掉，此操作不可恢复。`,
      confirmText: '删除',
      danger: true,
    })
    return ok ? deleteSession(key) : undefined
  }
  if (action === 'rename') {
    const title = await askText({
      title: '重命名会话',
      label: '会话名称',
      value: session.title || '',
      confirmText: '保存',
    })
    // null = 用户取消。空标题走不到这儿（对话框自己拦了），所以不必再判一次
    return title === null ? undefined : renameSession(key, title)
  }
  if (action === 'pin') return patchSession(key, { pinned: !session.pinned })
  if (action === 'archive') return patchSession(key, { archived: !session.archived })
}

function onDevUsernameChange(event) {
  setDevUsername(event.target.value.trim())
  location.reload() // 换了身份，会话、模型清单全都要重取
}
</script>

<template>
  <aside
    id="app-sidebar"
    class="sidebar"
    tabindex="-1"
    aria-label="会话列表"
    :role="state.mobileSidebarOpen ? 'dialog' : null"
    :aria-modal="state.mobileSidebarOpen ? 'true' : null"
  >
    <div class="brand">
      <div class="brand-lockup">
        <span class="brand-mark"><BrandMark /></span>
        <span class="brand-name" :title="platformName">{{ platformName }}</span>
      </div>
      <!--
        只负责**收起**。收起之后整条侧栏（连同这个按钮）都不在了，
        展开的入口在正文区顶栏 —— 见下面样式里那段说明。
      -->
      <button
        ref="closeButton"
        type="button"
        class="icon-btn"
        :title="state.mobileSidebarOpen ? '关闭会话列表' : '收起会话列表'"
        :aria-label="state.mobileSidebarOpen ? '关闭会话列表' : '收起会话列表'"
        @click="closeSidebar"
      >
        <AppIcon name="panel-close" :size="17" />
      </button>
    </div>

    <div class="sidebar-top">
      <button type="button" class="new-chat" :disabled="Boolean(state.live)" title="新对话" @click="startNewSession">
        <AppIcon name="square-pen" :size="16" /><span>新对话</span>
      </button>

      <!--
        项目切换器。
        选中某个项目之后，会话列表只显示它下面的对话，新开的对话也自动归进去 ——
        "在哪个项目里"是一个持续状态，不是每次新建时再选一遍的参数。
      -->
      <div v-if="state.features.projects" class="project-bar">
        <div class="select-wrap">
          <AppIcon name="folder" :size="14" class="select-icon" />
          <select :value="state.projectId" title="切换项目" @change="onProjectChange">
            <option value="">全部对话</option>
            <option v-for="project in state.projects" :key="project.id" :value="project.id">
              {{ project.name }}
            </option>
            <option value="__new__">＋ 新建项目…</option>
          </select>
          <AppIcon name="chevron-down" :size="13" class="select-caret" />
        </div>
        <button
          v-if="state.projectId"
          type="button"
          class="icon-btn"
          title="项目设置"
          @click="togglePanel('project')"
        >
          <AppIcon name="settings" :size="16" />
        </button>
      </div>

      <div v-if="state.history" class="search-box">
        <AppIcon name="search" :size="14" class="search-icon" />
        <input
          v-model="state.search"
          type="text"
          placeholder="搜索会话（含正文）"
          autocomplete="off"
          @input="scheduleSearch"
        />
        <button v-if="state.search" type="button" class="chip-x" title="清空" @click="state.search = ''; scheduleSearch()">
          <AppIcon name="x" :size="12" />
        </button>
      </div>
    </div>

    <nav v-if="state.history" class="session-list">
      <!-- 搜索态下列表整个换成命中结果：那是后端算的（含正文），不是本地过滤能拼出来的 -->
      <template v-if="state.searchHits">
        <div v-if="!state.searchHits.length" class="list-empty">没有匹配的会话</div>
        <template v-else>
          <div class="section-label">搜索到 {{ state.searchHits.length }} 条（含正文匹配）</div>
          <SessionRow
            v-for="session in state.searchHits"
            :key="session.sessionKey"
            :session="session"
            :active="session.sessionKey === state.activeKey"
            show-snippet
            @open="openSession"
            @action="onRowAction"
          />
        </template>
      </template>

      <template v-else>
        <div
          v-if="state.pendingNew"
          class="session-row pending"
          :class="{ active: !state.sessions.some((s) => s.sessionKey === state.activeKey) }"
        >
          <div class="session">
            <span class="title">新对话</span>
            <span class="meta">还没有消息</span>
          </div>
        </div>

        <template v-if="pinned.length">
          <div class="section-label">置顶</div>
          <SessionRow
            v-for="session in pinned"
            :key="session.sessionKey"
            :session="session"
            :active="session.sessionKey === state.activeKey"
            @open="openSession"
            @action="onRowAction"
          />
          <div v-if="others.length" class="section-label">最近</div>
        </template>

        <SessionRow
          v-for="session in others"
          :key="session.sessionKey"
          :session="session"
          :active="session.sessionKey === state.activeKey"
          @open="openSession"
          @action="onRowAction"
        />

        <!--
          翻页入口。从前没有它 —— 服务端硬编 LIMIT 200 且没有续页手段，
          第 201 条对话就此再也翻不到，而界面上看起来他就只有 200 条。
          `hasMore` 由服务端说了算，不靠"这一页装满了没"猜。
        -->
        <button
          v-if="state.sessionsHasMore"
          type="button"
          class="load-more"
          :disabled="state.sessionsLoadingMore"
          @click="loadMoreSessions"
        >
          {{ state.sessionsLoadingMore ? '加载中…' : '加载更早的对话' }}
        </button>

        <div v-if="!state.sessions.length && !state.pendingNew" class="list-empty">
          {{ state.projectId ? '这个项目下还没有对话' : '还没有会话，上面开一个' }}
        </div>
      </template>
    </nav>

    <div class="sidebar-foot">
      <!--
        这些入口**一行都不写死**：画什么、按什么顺序、显不显，全看服务端给的清单
        （见 src/menu/store.js）。前端只把 `label`/`icon` 画出来，并把手上的那个数字
        填进 `badge` —— 它既不知道一共有哪几项，也不知道某一项是给谁看的。

        从前这里是一串写死的按钮（每加一个入口要改这个文件），后台另存一份"显示哪几个"，
        两边只能靠人记住去对齐。
        漏对齐的两种表现都是用户先发现的：后台开了界面上没有，
        或者界面上挂着一个谁也藏不掉的入口。

        另一条**没写在这里**的约定：这一块仍然常驻 —— 一项功能不因为"这次打开
        什么都没有"就不给入口（作品库曾经那样做过：新装的部署里它等于不存在）。
        显不显示只在后台那一处配。
      -->
      <button
        v-for="item in state.menu"
        :key="item.id"
        type="button"
        class="navrow"
        :class="{ on: isMenuActive(item) }"
        :aria-current="isMenuActive(item) ? 'page' : undefined"
        @click="openMenuItem(item)"
      >
        <MenuIcon
          class="nav-agent"
          :item-id="item.id"
          :icon="item.icon"
          :size="item.id === 'agents' ? 18 : 16"
          :solid="isMenuActive(item)"
        />
        <span class="nav-label">{{ item.label }}</span>
        <span v-if="menuBadge(item) !== null" class="pill">{{ menuBadge(item) }}</span>
      </button>

      <div class="identity">
        <!--
          dev 模式的身份输入框必须**始终**渲染，不能挂在"接口调用成功"之后：
          后端信任 X-Username，没有它所有接口都 401，而这里又是唯一能填上它的地方 ——
          挂在成功之后就会死锁。
        -->
        <template v-if="devMode">
          <span class="identity-tag">AUTH_MODE=dev</span>
          <input
            class="username-input"
            placeholder="用户名"
            :value="getDevUsername()"
            @change="onDevUsernameChange"
          />
        </template>
        <template v-else-if="passwordMode">
          <!--
            用户名本身就是「我的账号」的入口：那一行原本只是个静态标签，
            而"我想改密码"时第一眼看的就是它。
          -->
          <button
            v-if="identityName()"
            type="button"
            class="identity-name as-button"
            :class="{ on: state.panel === 'account' }"
            title="我的账号 / 修改密码"
            @click="togglePanel('account')"
          >
            <UserIdentity :user="state.account" :fallback="identityName()" />
            <span v-if="isAdmin()" class="admin-dot" title="管理员" />
          </button>
          <button type="button" class="icon-btn" title="退出登录" @click="logout">
            <AppIcon name="log-out" :size="16" />
          </button>
        </template>
        <span v-else-if="identityName()" class="identity-name">
          <UserIdentity :user="state.account" :fallback="identityName()" />
        </span>
        <span v-else />

        <button
          type="button"
          class="icon-btn"
          :title="state.theme === 'dark' ? '切到浅色' : '切到深色'"
          @click="toggleTheme"
        >
          <AppIcon :name="state.theme === 'dark' ? 'sun' : 'moon'" :size="16" />
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  width: var(--sidebar-w);
  flex-shrink: 0;
  padding: 10px 8px;
  border-right: 1px solid var(--border);
  background: color-mix(in srgb, var(--secondary) 42%, var(--background));
  overflow: hidden;
  transition: width 0.18s ease;
}

/*
  收起来就是**收干净**：宽度归零，连边框和内边距一起收掉。

  曾经留着一条 50px 的窄轨放展开按钮，理由是"展开的入口不能跟着侧栏一起消失"。
  但那条窄轨在视觉上是一条谁也说不清是什么的灰边，而入口其实早就有了 ——
  正文区的顶栏（对话 / 作品库）在收起状态下都会显示展开按钮。
  一个功能有两个入口时，该去掉的是碍事的那个。

  ⚠️ 因此有一条约束：**每个能占据正文区的视图，顶栏都必须在 sidebarCollapsed
  时给出展开按钮**，否则用户会被关在一个再也打不开侧栏的页面里。
  今天是 ChatPage 和 ArtifactsPage 两个。

  里面的内容用 visibility 藏掉（不是 display:none）：保持原来的宽度让它被裁掉，
  而不是在动画过程中重排一遍。
*/
.layout.sidebar-collapsed .sidebar {
  width: 0;
  padding-inline: 0;
  border-right-width: 0;
}
.layout.sidebar-collapsed .sidebar > * {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.sidebar > * {
  min-width: calc(var(--sidebar-w) - 16px);
}
@media (prefers-reduced-motion: reduce) {
  .sidebar {
    transition: none;
  }
}

/*
  移动端把侧栏改成覆盖式抽屉。桌面端保留原来的固定列和手动收起行为；
  手机上没有理由让 272px 的导航永久吃掉正文宽度。
*/
@media (max-width: 1008px) {
  .sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 80;
    width: min(86vw, 320px);
    max-width: 320px;
    padding:
      max(10px, env(safe-area-inset-top))
      max(8px, env(safe-area-inset-right))
      max(10px, env(safe-area-inset-bottom))
      max(8px, env(safe-area-inset-left));
    border-right: 1px solid var(--border);
    box-shadow: 18px 0 44px -30px rgb(0 0 0 / 0.72);
    overflow-y: auto;
    overscroll-behavior: contain;
    transform: translateX(-100%);
    visibility: hidden;
    pointer-events: none;
    transition: transform 0.2s ease, visibility 0.2s ease;
  }
  .sidebar > * {
    min-width: 0;
  }
  /* 如果用户先在桌面收起过侧栏，进入手机宽度时仍要允许抽屉展开。 */
  .layout.sidebar-collapsed .sidebar {
    width: min(86vw, 320px);
    padding:
      max(10px, env(safe-area-inset-top))
      max(8px, env(safe-area-inset-right))
      max(10px, env(safe-area-inset-bottom))
      max(8px, env(safe-area-inset-left));
    border-right: 1px solid var(--border);
  }
  .layout.sidebar-collapsed .sidebar > * {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .layout.mobile-sidebar-open .sidebar {
    transform: none;
    visibility: visible;
    pointer-events: auto;
  }
  .layout.mobile-sidebar-open .sidebar > * {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
  }
}
@media (max-width: 1008px) and (prefers-reduced-motion: reduce) {
  .sidebar {
    transition: none;
  }
}

.brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 9px;
  padding: 6px 6px 14px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
}
.brand-lockup {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  border-radius: 6px;
  background: var(--brand-accent);
  color: #fff;
}
.brand-mark :deep(.brand-mark-svg) {
  width: 86%;
  height: 86%;
}
.brand-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sidebar-top {
  flex: 0 0 auto;
}

.new-chat {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 9px 11px;
  margin-bottom: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--background);
  color: var(--foreground);
  font-size: 14px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}
.new-chat:hover:not(:disabled) {
  background: var(--secondary);
}
.new-chat:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.project-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 8px;
}
.select-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  flex: 1;
}
.select-wrap select {
  width: 100%;
  padding: 6px 24px 6px 28px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--foreground);
  font-size: 13px;
  cursor: pointer;
  appearance: none;
}
.select-wrap select:hover {
  background: var(--secondary);
}
.select-icon,
.select-caret {
  position: absolute;
  color: var(--muted-foreground);
  pointer-events: none;
}
.select-icon {
  left: 8px;
}
.select-caret {
  right: 7px;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 6px;
}
.search-box input {
  width: 100%;
  padding: 7px 26px 7px 29px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--background);
  color: var(--foreground);
  font-size: 13px;
  outline: 0;
}
.search-box input::placeholder {
  color: var(--muted-foreground);
}
.search-box input:focus {
  border-color: color-mix(in srgb, var(--brand-accent) 45%, var(--border));
}
.search-icon {
  position: absolute;
  left: 9px;
  color: var(--muted-foreground);
  pointer-events: none;
}
.search-box .chip-x {
  position: absolute;
  right: 5px;
}

.session-list {
  flex: 1;
  min-height: 0;
  margin: 4px -2px 0;
  padding: 0 2px;
  overflow-y: auto;
}

.section-label {
  padding: 12px 10px 5px;
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.list-empty {
  padding: 18px 10px;
  color: var(--muted-foreground);
  font-size: 12.5px;
  line-height: 1.6;
}

/* 「加载更早的对话」。做得比会话行轻一档：它是个动作，不是列表内容 */
.load-more {
  width: 100%;
  margin: 6px 0 2px;
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12.5px;
  text-align: center;
  cursor: pointer;
}
.load-more:hover:not(:disabled) {
  background: var(--muted);
  color: var(--foreground);
}
.load-more:disabled {
  cursor: default;
  opacity: 0.6;
}

/* 还没落库的「新对话」行：和真会话长得一样，但不可点也没有菜单 */
.session-row.pending .session {
  padding: 7px 10px;
  border-radius: var(--radius-sm);
}
.session-row.pending.active .session {
  background: color-mix(in srgb, var(--foreground) 9%, transparent);
}
.session-row.pending .title {
  display: block;
  overflow: hidden;
  color: var(--foreground);
  font-size: 13.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-row.pending .meta {
  display: block;
  color: var(--muted-foreground);
  font-size: 11.5px;
}

.sidebar-foot {
  flex: 0 0 auto;
  padding-top: 8px;
  margin-top: 6px;
  border-top: 1px solid var(--border);
}
.navrow {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted-foreground);
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
/* 作品库是一个"去处"而不是一次动作，所以要有选中态 —— 否则用户不知道自己在哪 */
.navrow.on {
  background: color-mix(in srgb, var(--brand-accent) 12%, transparent);
  color: var(--foreground);
}

.navrow:hover {
  background: var(--secondary);
  color: var(--foreground);
}
.navrow .nav-agent {
  flex: 0 0 auto;
}
.navrow > .nav-label {
  flex: 1;
  min-width: 0;
}

.identity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  padding: 4px 4px 0 10px;
  margin-top: 4px;
  color: var(--muted-foreground);
  font-size: 12px;
}
.identity-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 用户名那一行在 password 模式下是可点的（我的账号），要看得出来能点 */
.identity-name.as-button {
  padding: 4px 7px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.identity-name.as-button:hover {
  background: color-mix(in srgb, var(--foreground) 7%, transparent);
}
.identity-name.as-button.on {
  background: color-mix(in srgb, var(--brand-accent) 14%, transparent);
  color: var(--foreground);
}
/* 管理员的一个小圆点。不写"管理员"三个字是因为这一行本来就窄，名字要优先 */
.admin-dot {
  width: 5px;
  height: 5px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--brand-accent);
}
.identity-tag {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: var(--warning);
  font-size: 10.5px;
}
.username-input {
  min-width: 0;
  flex: 1;
  padding: 4px 7px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--background);
  font-size: 12px;
  outline: 0;
}
</style>
