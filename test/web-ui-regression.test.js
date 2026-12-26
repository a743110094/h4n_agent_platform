// Optional real-browser regressions for responsive chat chrome and dialog failures.
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import {
  closeChrome,
  closeServer,
  delay,
  evaluate,
  findBrowser,
  freePort,
  launchChrome,
  setViewport,
} from './support/chrome-cdp.js'

const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
const browser = await findBrowser()
const options = { skip: browser ? false : 'No Chromium/Chrome executable is available' }
const fixtureHelpers = `
  const waitFor = async (predicate, message = 'timed out waiting for browser condition') => {
    const deadline = performance.now() + 8000
    while (performance.now() < deadline) {
      try { const value = predicate(); if (value) return value } catch {}
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw Error(message)
  }
`

test('narrow chat header keeps title and every action inside a 390px content area', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import ChatPage from '/src/pages/ChatPage.vue'
  import { api } from '/src/lib/api.js'
  import { loadModels, state } from '/src/stores/app.js'

  localStorage.setItem('ap.devUsername', 'ui-tester')
  api.models = async () => ({ faux: false, fauxModelId: null, models: [{ id: 'model-long', name: '一个很长但仍然需要可用的模型名称' }, { id: 'model-2', name: '备用模型' }], user: { username: 'ui-tester' } })
  state.authReady = true
  state.booted = true
  state.needLogin = false
  state.features = { artifacts: true }
  await loadModels()
  state.activeKey = 'session'
  state.sessions = [{ sessionKey: 'session', title: '一个很长但不能被压成零宽的会话标题' }]
  state.artifacts = [{ id: 'artifact' }]
  state.turns = [{ id: 'turn', blocks: [] }]
  createApp(ChatPage).mount('#app')
  await nextTick(); await nextTick()

  const head = document.querySelector('.thread-head')
  const title = document.querySelector('.thread-title')
  const actions = document.querySelector('.thread-actions')
  const select = actions.querySelector('.select-wrap select')
  const headRect = head.getBoundingClientRect(), actionsRect = actions.getBoundingClientRect()
  const selectRect = select?.getBoundingClientRect()
  if (head.scrollWidth > head.clientWidth || actions.scrollWidth > actions.clientWidth) throw Error('chat header overflows')
  if (title.getBoundingClientRect().width <= 0) throw Error('title collapsed to zero width')
  if (!select || !selectRect.width || getComputedStyle(select.closest('.select-wrap')).display === 'none') throw Error('model selector is hidden')
  select.value = 'model-2'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
  if (state.modelId !== 'model-2') throw Error('model selector cannot change model')
  if (actionsRect.right > headRect.right + 1 || actionsRect.bottom > headRect.bottom + 1) throw Error('actions clipped by header')
  if (document.documentElement.scrollWidth > innerWidth) throw Error('chat page overflows the 390px viewport')
  document.body.dataset.result = 'passed'
`, 390))

test('create-agent failure stays in the dialog as a visible alert', options, () => checkView(`
  import { createApp, h, nextTick, ref } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import Dialog from '/src/components/CreateAgentDialog.vue'
  import { api } from '/src/lib/api.js'

  let rejectCreate, calls = 0
  api.createAgent = () => { calls++; return new Promise((_, reject) => { rejectCreate = reject }) }
  const dialogRef = ref(null)
  createApp({ render: () => h(Dialog, { ref: dialogRef }) }).mount('#app')
  await nextTick()
  dialogRef.value.open()
  await nextTick(); await nextTick()

  const dialog = document.querySelector('dialog')
  const input = dialog.querySelector('input[type=text]')
  input.value = '失败测试'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  dialog.querySelector('button[type=submit]').click()
  dialog.querySelector('button[type=submit]').click()
  await nextTick()

  if (calls !== 1) throw Error('duplicate submission was not blocked')
  if (!dialog.open || !dialog.querySelector('.close-btn').disabled) throw Error('busy dialog is closable')
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  if (!dialog.open) throw Error('cancel closed a busy dialog')
  rejectCreate(new Error('服务端拒绝了创建请求'))
  await waitFor(() => dialog.querySelector('[role=alert]'), 'dialog error did not appear')

  const alert = dialog.querySelector('[role=alert]')
  if (!dialog.open || !alert?.textContent.includes('服务端拒绝了创建请求')) throw Error('dialog error is not visible: ' + dialog.innerText)
  if (dialog.querySelector('.close-btn').disabled) throw Error('dialog stayed busy after failure')

  dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  await nextTick()
  if (dialog.open) throw Error('Esc/cancel did not close an idle dialog')

  const trigger = document.createElement('button')
  trigger.id = 'dialog-trigger'
  document.body.append(trigger)
  trigger.focus()
  api.createAgent = async () => { calls++; return { agent: { id: 'created' } } }
  dialogRef.value.open()
  await nextTick(); await nextTick()
  const successInput = dialog.querySelector('input[type=text]')
  successInput.value = '成功测试'
  successInput.dispatchEvent(new Event('input'))
  await nextTick()
  dialog.querySelector('button[type=submit]').click()
  await waitFor(() => !dialog.open && calls === 2 && document.activeElement === trigger, 'successful submission did not close and restore focus')
  document.body.dataset.result = 'passed'
`, 390))

test('collapsed mobile sidebar stays untabbable and exposes focusable open state', options, () => checkView(`
  import { createApp, h, nextTick, ref } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import Sidebar from '/src/modules/sessions/components/AppSidebar.vue'
  import { state } from '/src/stores/app.js'

  const style = document.createElement('style')
  style.textContent = '*{transition:none!important;animation:none!important}'
  document.head.append(style)
  state.sidebarCollapsed = true
  state.mobileSidebarOpen = false
  const sidebarRef = ref(null)
  const app = { setup() { return () => h('div', { class: ['layout', state.sidebarCollapsed ? 'sidebar-collapsed' : '', state.mobileSidebarOpen ? 'mobile-sidebar-open' : ''] }, [h(Sidebar, { ref: sidebarRef })]) } }
  createApp(app).mount('#app')
  await waitFor(() => {
    const sidebar = document.querySelector('#app-sidebar')
    return sidebar && getComputedStyle(sidebar).visibility === 'hidden'
  }, 'closed collapsed sidebar did not settle')

  let sidebar = document.querySelector('#app-sidebar')
  let visibleButtons = [...sidebar.querySelectorAll('button')].filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  if (getComputedStyle(sidebar).visibility !== 'hidden' || visibleButtons.length) throw Error('closed collapsed sidebar remains focusable')

  state.mobileSidebarOpen = true
  await waitFor(() => getComputedStyle(document.querySelector('#app-sidebar')).visibility === 'visible', 'open sidebar did not become visible')
  sidebarRef.value.focusInitial()
  sidebar = document.querySelector('#app-sidebar')
  if (getComputedStyle(sidebar).visibility !== 'visible' || !sidebar.contains(document.activeElement)) throw Error('open sidebar did not receive focus: ' + JSON.stringify({ className: sidebar.parentElement.className, visibility: getComputedStyle(sidebar).visibility, active: document.activeElement?.outerHTML?.slice(0, 100) }))
  if (document.activeElement.getAttribute('aria-label') !== '关闭会话列表') throw Error('focus did not land on the close control')
  document.body.dataset.result = 'passed'
`, 500))

test('app drawer traps focus and X returns it to the mobile trigger', options, () => checkView(`
  import { createApp, h } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import Sidebar from '/src/modules/sessions/components/AppSidebar.vue'
  import { useMobileSidebar } from '/src/lib/mobile-sidebar.js'
  import { state } from '/src/stores/app.js'

  const style = document.createElement('style')
  style.textContent = '*{transition:none!important;animation:none!important}'
  document.head.append(style)
  state.sidebarCollapsed = true
  state.mobileSidebarOpen = false
  const app = { setup() {
    const drawer = useMobileSidebar(state)
    addEventListener('keydown', drawer.onKeydown)
    return () => h('div', { class: ['layout', 'sidebar-collapsed', state.mobileSidebarOpen ? 'mobile-sidebar-open' : ''] }, [
      h('button', { ref: drawer.mobileNavButton, class: 'mobile-nav-btn', onClick: drawer.openMobileSidebar }, '会话'),
      h(Sidebar, { ref: drawer.sidebarRef, onRequestClose: () => drawer.closeMobileSidebar() }),
    ])
  } }
  createApp(app).mount('#app')
  await waitFor(() => document.querySelector('.mobile-nav-btn'), 'drawer trigger did not mount')
  document.body.style.overflow = 'scroll'
  const trigger = document.querySelector('.mobile-nav-btn')
  trigger.click()
  await waitFor(() => document.querySelector('#app-sidebar')?.contains(document.activeElement) && document.body.style.overflow === 'hidden', 'drawer did not open modally')

  const sidebar = document.querySelector('#app-sidebar')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
  if (!sidebar.contains(document.activeElement)) throw Error('drawer focus escaped on Shift+Tab')

  sidebar.querySelector('.brand .icon-btn').click()
  await waitFor(() => !document.querySelector('.layout').classList.contains('mobile-sidebar-open') && document.activeElement === trigger && document.body.style.overflow === 'scroll', 'X did not close drawer and restore focus/overflow')
  document.body.dataset.result = 'passed'
`, 500))

test('768px authenticated shell uses the drawer and keeps model selection reachable', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import App from '/src/App.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  const style = document.createElement('style')
  style.textContent = '*{transition:none!important;animation:none!important}'
  document.head.append(style)
  localStorage.setItem('ap.devUsername', 'ui-tester')
  api.health = async () => ({ authMode: 'dev', features: {} })
  api.models = async () => ({ faux: false, fauxModelId: null, models: [{ id: 'model-1', name: '模型一' }, { id: 'model-2', name: '模型二' }], user: { username: 'ui-tester' } })
  api.skills = async () => ({ skills: [], usable: true })
  api.menu = async () => ({ items: [] })
  api.listSessions = async () => ({ sessions: [], nextCursor: '', hasMore: false })
  document.body.style.overflow = 'scroll'
  createApp(App).mount('#app')

  await waitFor(() => document.querySelector('.mobile-nav-btn') && state.booted && state.models.length, '768px app shell did not boot: ' + state.loginError + ' / ' + state.banner)
  state.activeKey = 'session'
  state.sessions = [{ sessionKey: 'session', title: '平板宽度下的会话标题' }]
  state.artifacts = [{ id: 'artifact' }]
  state.turns = [{ id: 'turn', blocks: [] }]
  await nextTick(); await nextTick()

  const head = document.querySelector('.thread-head')
  const select = document.querySelector('.thread-actions .select-wrap select')
  const sidebar = document.querySelector('#app-sidebar')
  if (innerWidth !== 768) throw Error('viewport was not 768px: ' + innerWidth)
  if (getComputedStyle(document.querySelector('.mobile-bar')).display === 'none') throw Error('tablet shell did not use drawer layout')
  if (getComputedStyle(sidebar).visibility !== 'hidden') throw Error('desktop sidebar still consumes tablet width')
  if (head.scrollWidth > head.clientWidth) throw Error('768px chat header overflows')
  if (!select || !select.getBoundingClientRect().width) throw Error('768px model selector is unavailable: ' + JSON.stringify({ models: state.models.length, select: select?.outerHTML?.slice(0, 80), wrap: select?.closest('.select-wrap')?.getBoundingClientRect().width }))
  select.value = 'model-2'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
  if (state.modelId !== 'model-2') throw Error('768px model selector cannot change model')

  document.querySelector('.mobile-nav-btn').click()
  await waitFor(() => state.mobileSidebarOpen && document.body.style.overflow === 'hidden', '768px drawer did not lock body scrolling')
  state.view = 'agents'
  await waitFor(() => !state.mobileSidebarOpen && document.body.style.overflow === 'scroll', 'route switch did not restore the externally owned body overflow')
  document.body.dataset.result = 'passed'
`, 768))

test('MCP catalog failure recovers through local retry', options, () => checkView(`
  import { createApp, h, nextTick, ref } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import McpBindings from '/src/components/McpBindings.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  state.features = { ...state.features, mcp: true }
  let calls = 0
  api.getMcpCatalog = async () => {
    calls++
    if (calls === 1) throw Error('offline')
    return { servers: [{ id: 'server-1', name: '测试连接器', code: 'test', description: '恢复成功' }] }
  }
  const ids = ref([])
  createApp({ render: () => h(McpBindings, { modelValue: ids.value, 'onUpdate:modelValue': value => { ids.value = value } }) }).mount('#app')
  await waitFor(() => document.querySelector('[role=alert]'), 'catalog failure did not appear')
  if (!document.querySelector('[role=alert]')) throw Error('catalog failure is not visible')
  document.querySelector('.retry').click()
  await waitFor(() => !document.querySelector('[role=alert]') && document.querySelector('input[type=checkbox]') && calls === 2, 'catalog retry did not recover')
  document.body.dataset.result = 'passed'
`, 500))

test('admin usage toolbar wraps instead of clipping just above 1600px', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AdminPage from '/src/pages/AdminPage.vue'
  import { state } from '/src/stores/app.js'

  state.authReady = true
  state.needLogin = false
  state.booted = true
  state.account = { username: 'admin', role: 'admin' }
  state.features = {}
  state.adminTab = 'usage'
  state.adminSearch = ''
  state.adminUsage = {
    enabled: true,
    group: 'user',
    total: { tokens: 822772, input: 687479, output: 135293, cacheRead: 1372814, runs: 234 },
    userCount: 2,
    modelCount: 8,
    since: null,
    users: [{ username: 'a-very-long-account-name-that-must-not-compress-navigation', tokens: 686981, models: [] }],
    models: [],
  }
  state.adminUsageHasMore = false
  state.adminUsageLoading = false
  state.adminUsageLoadingMore = false
  createApp(AdminPage).mount('#app')
  await nextTick(); await nextTick()

  const head = document.querySelector('.ad-head')
  const nav = document.querySelector('.tabs')
  const tools = document.querySelector('.head-tools')
  const headRect = head.getBoundingClientRect(), toolsRect = tools.getBoundingClientRect()
  if (innerWidth !== 1601) throw Error('viewport was not 1601px: ' + innerWidth)
  if (head.scrollWidth > head.clientWidth || nav.scrollWidth > nav.clientWidth) throw Error('admin toolbar overflows')
  if (toolsRect.right > headRect.right + 1 || toolsRect.bottom > headRect.bottom + 1) throw Error('admin tools clipped')
  if (headRect.height <= 54) throw Error('admin header did not wrap at 1601px')
  document.body.dataset.result = 'passed'
`, 1601))

test('visual audit: mobile artifact and authenticated market headers stay inside 390px', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import ArtifactsPage from '/src/pages/ArtifactsPage.vue'
  import MarketPage from '/src/pages/MarketPage.vue'
  import { state } from '/src/stores/app.js'

  const root = document.querySelector('#app')
  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, sidebarCollapsed: false,
    features: { artifacts: true }, libraryArtifacts: [{ id: 'a', title: '作品', kind: 'web', version: 1, updatedAt: '2026-12-26T00:00:00Z', versions: [{ n: 1, files: [{ path: 'index.html' }] }] }],
    librarySearch: '', libraryKind: '', libraryLoading: false, marketItems: [{ token: 't', title: '作品', kind: 'web', updatedAt: '2026-12-26T00:00:00Z', author: '测试', fileCount: 1, views: 2 }],
    marketSearch: '', marketKind: '', marketLoading: false, marketNote: '',
  })

  let app = createApp(ArtifactsPage)
  app.mount(root)
  await nextTick(); await nextTick()
  let header = document.querySelector('.lib-head')
  let action = [...document.querySelectorAll('.lib-head button')].find(button => button.textContent.includes('新建作品'))
  if (!header || header.scrollWidth > header.clientWidth + 1) throw Error('artifact header still overflows at 390px')
  if (!action || action.getBoundingClientRect().right > innerWidth + 1) throw Error('artifact primary action is clipped at 390px')
  app.unmount()
  root.innerHTML = ''

  app = createApp(MarketPage)
  app.mount(root)
  await nextTick(); await nextTick()
  header = document.querySelector('.mk-head')
  const title = document.querySelector('.mk-head h1')
  const lineHeight = parseFloat(getComputedStyle(title).lineHeight) || parseFloat(getComputedStyle(title).fontSize) * 1.5
  if (header.scrollWidth > header.clientWidth + 1) throw Error('authenticated market header overflows at 390px')
  if (title.getBoundingClientRect().height > lineHeight * 1.35) throw Error('market title wraps into multiple lines at 390px')
  if (document.documentElement.scrollWidth > innerWidth) throw Error('artifact/market page overflows the 390px viewport')
  document.body.dataset.result = 'passed'
`, 390))

test('visual audit: narrow admin tables use a readable horizontal region instead of character stacking', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AdminPage from '/src/pages/AdminPage.vue'
  import { state } from '/src/stores/app.js'

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, account: { username: 'admin', role: 'admin' },
    features: { agents: true }, adminTab: 'models', adminSearch: '', adminNote: '', adminNoteWarn: false,
    adminModelsMeta: { effective: true, llmMode: 'db', encrypted: true, currency: 'CNY' },
    adminModels: [{ id: 'm1', name: '主力推理模型', model: 'gpt-5.2', enabled: true, input: ['text'], groups: ['g1'], keyMask: 'sk-••••1234' }],
    adminModelStats: { total: 1, enabled: 1 }, adminGroups: [{ id: 'g1', name: '产品研发', description: '产品与研发日常使用', isDefault: true }],
    adminGroupsLoading: false, adminModelsLoading: false,
  })
  createApp(AdminPage).mount('#app')
  await nextTick(); await nextTick()

  const assertTable = (selector, cellSelector) => {
    const table = document.querySelector(selector)
    if (!table) throw Error('missing table: ' + selector)
    let scroller = table.parentElement
    while (scroller && scroller !== document.querySelector('#app')) {
      const style = getComputedStyle(scroller)
      if (['auto', 'scroll'].includes(style.overflowX) && scroller.scrollWidth > scroller.clientWidth + 1) break
      scroller = scroller.parentElement
    }
    if (!scroller || scroller === document.querySelector('#app')) throw Error('table has no discoverable horizontal scroll region: ' + selector)
    const cell = table.querySelector(cellSelector)
    if (!cell) throw Error('missing table cell: ' + cellSelector)
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node)
      const tops = Array.from(range.getClientRects()).filter(rect => rect.width > 1).map(rect => Math.round(rect.top))
      if (new Set(tops).size > 1) throw Error('table cell stacks text vertically: ' + selector)
    }
  }

  assertTable('.users.models', 'tbody td:first-child')
  state.adminTab = 'groups'
  state.adminGroups = [{ id: 'g1', name: '产品研发', description: '产品与研发日常使用，覆盖设计、研发和发布流程', isDefault: true }]
  await nextTick(); await nextTick()
  assertTable('.users.groups', 'tbody tr:first-child td:nth-child(2)')

  state.adminTab = 'users'
  state.adminUsers = [{ username: 'zhou-ming-with-a-long-account-name', nickname: '周明', role: 'user', disabled: false, groupId: 'g1', createdAt: '2026-12-26T00:00:00Z' }]
  state.adminStats = { total: 1, admins: 0 }
  state.adminGroups = [{ id: 'g1', name: '产品研发', description: '', isDefault: true }]
  await nextTick(); await nextTick()
  assertTable('.users.accounts', 'tbody tr:first-child td:first-child')

  state.adminTab = 'audit'
  state.adminAuditMode = 'operations'
  state.adminAuditLoaded.operations = true
  state.adminAuditLoading.operations = false
  state.adminAuditTotal.operations = 1
  state.adminAuditItems.operations = [{ id: 'op-1', occurredAt: '2026-12-26T00:00:00Z', operatorName: '李若溪', action: 'role_change', objectType: 'account_role', objectName: '周明', result: 'ok' }]
  await nextTick(); await nextTick()
  assertTable('.users.audit-table', 'tbody tr:first-child td:nth-child(2)')
  if (document.documentElement.scrollWidth > innerWidth) throw Error('admin page overflows the 390px viewport')
  document.body.dataset.result = 'passed'
`, 390))

test('visual audit: admin menu footer keeps restore action inside 390px', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AdminPage from '/src/pages/AdminPage.vue'
  import { state } from '/src/stores/app.js'

  const root = document.querySelector('#app')
  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, account: { username: 'admin', role: 'admin' }, features: {},
    adminTab: 'menu', adminMenu: [{ id: 'one', label: '智能体', icon: 'sparkle', enabled: true, available: true }],
    adminMenuLoading: false, adminBusy: false,
  })
  createApp(AdminPage).mount(root)
  await nextTick(); await nextTick()
  const foot = document.querySelector('.menu-foot')
  const button = [...foot.querySelectorAll('button')].find(item => item.textContent.includes('恢复默认'))
  if (foot.scrollWidth > foot.clientWidth + 1) throw Error('menu footer still overflows')
  if (!button || button.getBoundingClientRect().right > innerWidth + 1) throw Error('restore button is clipped')
  if (document.documentElement.scrollWidth > innerWidth) throw Error('admin menu page overflows the 390px viewport')
  document.body.dataset.result = 'passed'
`, 390))

test('visual audit: empty artifact and cron pages expose one primary action each', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import ArtifactsPage from '/src/pages/ArtifactsPage.vue'
  import CronPage from '/src/pages/CronPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, features: { artifacts: true, cron: true },
    libraryArtifacts: [], librarySearch: '', libraryKind: '', libraryLoading: false,
    crons: [], cronsLoading: false, cronNote: '', cronNoteWarn: false,
  })
  api.listCrons = async () => ({ crons: [], scheduler: { running: true, credentialMode: 'stored' } })
  const count = label => [...document.querySelectorAll('button.primary-btn')].filter(button => button.textContent.includes(label)).length

  let app = createApp(ArtifactsPage)
  app.mount('#app')
  await nextTick(); await nextTick()
  if (count('新建作品') !== 1) throw Error('artifact empty state has ' + count('新建作品') + ' primary actions')
  app.unmount()
  document.querySelector('#app').innerHTML = ''

  app = createApp(CronPage)
  app.mount('#app')
  await waitFor(() => document.querySelector('.cron .empty'), 'cron empty state did not render')
  if (count('新建定时任务') !== 1) throw Error('cron empty state has ' + count('新建定时任务') + ' primary actions')
  document.body.dataset.result = 'passed'
`, 500))

test('visual audit: unfocused form controls meet 3:1 boundary contrast in both themes', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import LoginOverlay from '/src/modules/account/components/LoginOverlay.vue'
  import { state } from '/src/stores/app.js'

  state.needLogin = true
  state.loginError = ''
  state.health = { authMode: 'password' }
  createApp(LoginOverlay).mount('#app')
  await nextTick(); await nextTick()
  const input = document.querySelector('input')
  const rgb = value => {
    const values = String(value).match(/[\\d.]+/g)?.map(Number) || [0, 0, 0]
    return values.slice(0, 3)
  }
  const luminance = value => rgb(value).map(channel => channel / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
  const ratio = (a, b) => {
    const first = luminance(a), second = luminance(b)
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
  }
  const measure = async theme => {
    document.documentElement.dataset.theme = theme
    state.theme = theme
    await nextTick()
    input.blur()
    const style = getComputedStyle(input)
    let background = style.backgroundColor
    if (!/\\d/.test(background) || background.startsWith('rgba(0, 0, 0, 0')) background = getComputedStyle(input.parentElement).backgroundColor
    return ratio(style.borderTopColor, background)
  }
  const light = await measure('light')
  const dark = await measure('dark')
  if (light < 3) throw Error('light control boundary contrast is ' + light.toFixed(2) + ':1')
  if (dark < 3) throw Error('dark control boundary contrast is ' + dark.toFixed(2) + ':1')
  document.body.dataset.result = 'passed'
`, 500))

test('visual follow-up: every real page search surface and its hover state meet 3:1', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import ArtifactsPage from '/src/pages/ArtifactsPage.vue'
  import MarketPage from '/src/pages/MarketPage.vue'
  import AdminPage from '/src/pages/AdminPage.vue'
  import ConnectorsPage from '/src/pages/ConnectorsPage.vue'
  import MemoryPage from '/src/pages/MemoryPage.vue'
  import CronPage from '/src/pages/CronPage.vue'
  import SkillsPage from '/src/pages/SkillsPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  api.getMcpCatalog = async () => ({ servers: [] })
  api.getMemory = async () => ({ content: '', revision: 'r1', count: 0 })
  api.listCrons = async () => ({ crons: [], scheduler: { running: true, credentialMode: 'platform' } })
  api.skills = async () => ({ skills: [], usable: true })

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, sidebarCollapsed: false,
    account: { username: 'admin', role: 'admin' }, projectId: 'project-1', activeKey: 'session-1',
    features: { artifacts: true, mcp: true, memory: true, cron: true, skills: true },
    libraryArtifacts: [{ id: 'a', title: '作品', kind: 'web', version: 1, updatedAt: '2026-12-26T00:00:00Z', versions: [{ n: 1, files: [{ path: 'index.html' }] }] }],
    librarySearch: '', libraryKind: '', libraryLoading: false,
    marketItems: [{ token: 't', title: '作品', kind: 'web', updatedAt: '2026-12-26T00:00:00Z', author: '测试', fileCount: 1, views: 2 }],
    marketSearch: '', marketKind: '', marketLoading: false, marketNote: '',
    adminTab: 'models', adminSearch: '', adminNote: '', adminNoteWarn: false,
    adminModels: [{ id: 'm1', name: '主力模型', model: 'gpt-5.2', enabled: true, input: ['text'], groups: [], keyMask: 'sk-••••' }],
    adminModelsLoading: false, adminModelsMeta: { effective: true, llmMode: 'db', encrypted: true, currency: 'CNY' },
    adminModelStats: { total: 1, enabled: 1 }, adminGroups: [], adminGroupsLoading: false,
    crons: [], cronsLoading: false, skills: [{ name: 'skill', displayName: '技能', description: '说明' }], skillsNote: '',
    memoryDocs: { personal: { content: '', revision: 'r1', count: 0 }, project: { content: '', revision: 'r2', count: 0 }, session: { content: '', revision: 'r3', count: 0 } },
    memoryLoading: false, memoryNote: '', memoryScope: 'personal',
  })

  const rgb = value => (String(value).match(/[\\d.]+/g)?.map(Number) || [0, 0, 0]).slice(0, 3)
  const luminance = value => rgb(value).map(channel => channel / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
  const ratio = (a, b) => {
    const first = luminance(a), second = luminance(b)
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
  }
  const background = element => {
    for (let node = element; node; node = node.parentElement) {
      const value = getComputedStyle(node).backgroundColor
      const alpha = Number(value.match(/[\\d.]+/g)?.[3] ?? 1)
      if (alpha > 0.95) return value
    }
    return getComputedStyle(document.body).backgroundColor
  }
  const assertBoundary = (label, boundary) => {
    if (!boundary?.matches('[data-control-boundary]')) throw Error(label + ' does not expose a control boundary')
    const value = ratio(getComputedStyle(boundary).borderTopColor, background(boundary))
    if (value < 3) throw Error(label + ' boundary contrast is ' + value.toFixed(2) + ':1')
  }

  const root = document.querySelector('#app')
  const cases = [
    ['artifacts', ArtifactsPage],
    ['market', MarketPage],
    ['admin', AdminPage],
    ['connectors', ConnectorsPage],
    ['memory', MemoryPage],
    ['cron', CronPage],
    ['skills', SkillsPage],
  ]
  for (const [label, Component] of cases) {
    const app = createApp(Component)
    app.mount(root)
    await waitFor(() => root.querySelector('.search[data-control-boundary]'), label + ' search did not render')
    for (const theme of ['light', 'dark']) {
      document.documentElement.dataset.theme = theme
      state.theme = theme
      await nextTick()
      assertBoundary(label + ' ' + theme, root.querySelector('.search[data-control-boundary]'))
    }
    app.unmount()
    root.innerHTML = ''
  }

  document.documentElement.dataset.theme = 'light'
  state.theme = 'light'
  createApp(MarketPage).mount(root)
  await waitFor(() => root.querySelector('.search[data-control-boundary]'), 'market hover fixture did not render')
  window.__checkHoverBoundary = async () => {
    const boundary = root.querySelector('.search[data-control-boundary]')
    for (const theme of ['light', 'dark']) {
      document.documentElement.dataset.theme = theme
      state.theme = theme
      await nextTick()
      const probe = document.createElement('span')
      probe.style.color = 'var(--control-border-hover)'
      document.body.append(probe)
      const expected = getComputedStyle(probe).color
      probe.remove()
      const style = getComputedStyle(boundary)
      if (rgb(style.borderTopColor).join() !== rgb(expected).join()) {
        throw Error(theme + ' search hover did not use --control-border-hover: ' + style.borderTopColor)
      }
      assertBoundary('market hover ' + theme, boundary)
    }
    document.body.dataset.result = 'passed'
  }
  document.body.dataset.phase = 'hover-ready'
`, 1440, { hoverSelector: '.search[data-control-boundary]', afterHover: 'window.__checkHoverBoundary()' }))

test('visual audit: connector whitelist URL input uses available row width', options, () => checkView(`
  import { createApp } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import ConnectorGrants from '/src/modules/connectors/ConnectorGrants.vue'
  import { api } from '/src/lib/api.js'

  api.getConnectorGrants = async () => ({ urls: ['https://gitlab.example.com/mcp'] })
  createApp(ConnectorGrants).mount('#app')
  await waitFor(() => document.querySelector('form input'), 'connector grant input did not render')
  const input = document.querySelector('form input')
  if (input.getBoundingClientRect().width < 500) throw Error('URL input remains cramped: ' + input.getBoundingClientRect().width + 'px')
  document.body.dataset.result = 'passed'
`, 1440))

test('visual audit: MCP create form uses the shared right-aligned action footer', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AdminPage from '/src/pages/AdminPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, account: { username: 'admin', role: 'admin' },
    features: { mcp: true }, adminTab: 'connectors', adminLoading: false,
  })
  api.getMcp = async () => ({ version: 1, mcpServers: {} })
  api.getConnectorGrants = async () => ({ urls: [] })
  createApp(AdminPage).mount('#app')
  await nextTick(); await nextTick()
  await waitFor(() => document.querySelector('button') && [...document.querySelectorAll('button')].find(button => button.textContent.includes('添加服务器')), 'add server trigger did not render')
  ;[...document.querySelectorAll('button')].find(button => button.textContent.includes('添加服务器')).click()
  await waitFor(() => document.querySelector('.create-foot'), 'MCP create form did not open')
  const form = document.querySelector('.management .create')
  const save = [...document.querySelectorAll('.create-foot button')].find(button => button.textContent.trim() === '保存')
  if (!save || form.getBoundingClientRect().right - save.getBoundingClientRect().right > 24) throw Error('MCP form primary action is not right-aligned')
  document.body.dataset.result = 'passed'
`, 1440))

test('visual audit: group guidance no longer forms full-width text walls', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AdminPage from '/src/pages/AdminPage.vue'
  import { state } from '/src/stores/app.js'

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, account: { username: 'admin', role: 'admin' }, features: {},
    adminTab: 'groups', adminGroups: [], adminModels: [], adminQuotaTimezone: 'Asia/Shanghai', adminGroupsLoading: false,
  })
  createApp(AdminPage).mount('#app')
  await nextTick(); await nextTick()
  const notes = Array.from(document.querySelectorAll('.ad-body > .note'))
  if (notes.length !== 1) throw Error('group guidance is still split into ' + notes.length + ' full-width notes')
  if (notes[0].getBoundingClientRect().width > 1100) throw Error('group guidance still spans the full desktop width: ' + notes[0].getBoundingClientRect().width)
  if (!notes[0].textContent.includes('每人各有 100 万') || !notes[0].textContent.includes('「用量」页那张表一致')) {
    throw Error('group guidance lost per-person quota or usage-table semantics')
  }
  document.body.dataset.result = 'passed'
`, 1440))

test('visual audit: agent resource disclosure uses the site icon vocabulary', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AgentsPage from '/src/pages/AgentsPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  const agent = { id: 'a1', name: '交付审查员', author: 'me', currentVersion: 1, usageCount: 2, description: '审查交付', taskExample: '请审查', resources: { connectors: ['GitLab'], skills: ['一', '二', '三', '四'], knowledgeBaseIds: [] } }
  Object.assign(state, { authReady: true, booted: true, needLogin: false, features: { agents: true }, user: { username: 'me' }, agentMarketStatus: 'ready', agents: [agent], marketAgents: [] })
  api.agentMarket = async () => ({ agents: [] })
  api.listAgents = async () => ({ agents: [agent] })
  createApp(AgentsPage).mount('#app')
  const tabs = () => Array.from(document.querySelectorAll('.switch button'))
  await waitFor(() => tabs().find(button => button.textContent.includes('我的智能体')), 'agent tabs did not render')
  tabs().find(button => button.textContent.includes('我的智能体')).click()
  await waitFor(() => document.querySelector('.resources summary'), 'resource disclosure did not render')
  if (!document.querySelector('.resources summary svg')) throw Error('resource disclosure still uses the native marker without an AppIcon')
  document.body.dataset.result = 'passed'
`, 500))

test('visual audit: agent card actions share a footer baseline in one row', options, () => checkView(`
  import { createApp } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AgentsPage from '/src/pages/AgentsPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  const base = { author: 'me', currentVersion: 1, usageCount: 2, taskExample: '示例问题' }
  const agents = [
    Object.assign({}, base, { id: 'a1', name: '长内容卡片', description: '很长的说明'.repeat(10), resources: { connectors: ['GitLab'], skills: ['一', '二', '三', '四'], knowledgeBaseIds: ['一', '二'] } }),
    Object.assign({}, base, { id: 'a2', name: '短内容卡片', description: '短说明', resources: { connectors: [], skills: [], knowledgeBaseIds: [] } }),
    Object.assign({}, base, { id: 'a3', name: '普通卡片', description: '普通说明', resources: { connectors: ['Jira'], skills: [], knowledgeBaseIds: [] } }),
  ]
  Object.assign(state, { authReady: true, booted: true, needLogin: false, features: { agents: true }, user: { username: 'me' }, agentMarketStatus: 'ready', agents, marketAgents: [] })
  api.agentMarket = async () => ({ agents: [] })
  api.listAgents = async () => ({ agents })
  createApp(AgentsPage).mount('#app')
  const tabs = () => Array.from(document.querySelectorAll('.switch button'))
  await waitFor(() => tabs().find(button => button.textContent.includes('我的智能体')), 'agent tabs did not render')
  tabs().find(button => button.textContent.includes('我的智能体')).click()
  await waitFor(() => document.querySelectorAll('.cards article footer').length === 3, 'agent cards did not render')
  const tops = Array.from(document.querySelectorAll('.cards article footer')).map(footer => Math.round(footer.getBoundingClientRect().top))
  const highest = tops.reduce((value, top) => Math.max(value, top), -Infinity)
  const lowest = tops.reduce((value, top) => Math.min(value, top), Infinity)
  if (highest - lowest > 2) throw Error('agent action footers are misaligned: ' + JSON.stringify(tops))
  document.body.dataset.result = 'passed'
`, 1440))

test('visual audit: agent market retry uses the site control styling', options, () => checkView(`
  import { createApp } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AgentsPage from '/src/pages/AgentsPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  Object.assign(state, { authReady: true, booted: true, needLogin: false, features: { agents: true }, user: { username: 'me' }, agents: [], marketAgents: [], agentMarketStatus: 'idle' })
  api.agentMarket = async () => { throw Error('offline') }
  api.listAgents = async () => ({ agents: [] })
  createApp(AgentsPage).mount('#app')
  const retry = await waitFor(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === '重试'), 'retry button did not render')
  const radius = parseFloat(getComputedStyle(retry).borderRadius)
  if (radius < 6) throw Error('retry still looks like a browser-native button: radius ' + radius)
  document.body.dataset.result = 'passed'
`, 500))

test('visual audit: artifact empty copy does not expose Markdown syntax', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import ArtifactsPage from '/src/pages/ArtifactsPage.vue'
  import { state } from '/src/stores/app.js'

  Object.assign(state, { authReady: true, booted: true, needLogin: false, features: { artifacts: true }, libraryArtifacts: [], libraryLoading: false, librarySearch: '', libraryKind: '' })
  createApp(ArtifactsPage).mount('#app')
  await nextTick(); await nextTick()
  const lead = document.querySelector('.guide-lead')
  if (lead.textContent.includes('**')) throw Error('artifact empty copy exposes Markdown markers')
  if (!lead.querySelector('strong')?.textContent.includes('成品')) throw Error('the word 成品 is not rendered as emphasis')
  document.body.dataset.result = 'passed'
`, 500))

test('visual review: invalid GenUI inputs keep their error border', options, () => checkView(`
  import { createApp, h, nextTick } from 'vue'
  import { StateProvider } from '@json-render/vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import '/src/modules/genui/genui.css'
  import GenInput from '/src/modules/genui/components/GenInput.vue'

  createApp({
    render: () => h(StateProvider, { initialState: {} }, {
      default: () => h('div', [
        h(GenInput, { label: '正常字段', value: 'ok', binding: 'known' }),
        h(GenInput, { label: '错误字段', error: '必须填写', binding: 'missing' }),
      ]),
    }),
  }).mount('#app')
  await nextTick(); await nextTick()
  const inputs = document.querySelectorAll('.gen-input')
  if (inputs.length !== 2) throw Error('GenUI fields did not render')
  const normal = getComputedStyle(inputs[0]).borderTopColor
  const invalid = getComputedStyle(inputs[1]).borderTopColor
  if (inputs[1].getAttribute('aria-invalid') !== 'true') throw Error('invalid field lost its ARIA state')
  if (invalid === normal) throw Error('invalid border was overwritten by the neutral control border')
  document.body.dataset.result = 'passed'
`, 500))

test('visual follow-up: native and GenUI controls keep 3:1 default, hover and semantic states', options, () => checkView(`
  import { createApp, h, nextTick } from 'vue'
  import { StateProvider } from '@json-render/vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import '/src/modules/genui/genui.css'
  import GenTagInput from '/src/modules/genui/components/GenTagInput.vue'

  const muted = document.createElement('section')
  muted.id = 'muted-controls'
  muted.style.cssText = 'display:grid;gap:8px;padding:12px;background:var(--muted)'
  muted.innerHTML = [
    '<input data-hover-native aria-label="hover input" value="input" style="border:1px solid var(--border);background:var(--muted);color:var(--foreground)" />',
    '<select data-hover-native aria-label="hover select" style="border:1px solid var(--border);background:var(--muted);color:var(--foreground)"><option>select</option></select>',
    '<textarea data-hover-native aria-label="hover textarea" style="border:1px solid var(--border);background:var(--muted);color:var(--foreground)">textarea</textarea>',
    '<input id="semantic-error" aria-invalid="true" value="error" style="border:1px solid rgb(180, 35, 24);background:var(--muted);color:var(--foreground)" />',
    '<input id="semantic-disabled" disabled value="disabled" style="border:1px solid var(--border);background:var(--muted);color:var(--foreground)" />',
  ].join('')
  document.body.append(muted)

  createApp({
    render: () => h(StateProvider, { initialState: {} }, {
      default: () => h('div', [
        h(GenTagInput, { label: '标签', value: ['one'], binding: 'tags' }),
        h(GenTagInput, { label: '错误标签', error: '至少增加一项', value: [], binding: 'invalidTags' }),
      ]),
    }),
  }).mount('#app')
  await nextTick(); await nextTick()

  const rgb = value => (String(value).match(/[\\d.]+/g)?.map(Number) || [0, 0, 0]).slice(0, 3)
  const luminance = value => rgb(value).map(channel => channel / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
  const ratio = (a, b) => {
    const first = luminance(a), second = luminance(b)
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
  }
  const background = element => {
    for (let node = element; node; node = node.parentElement) {
      const value = getComputedStyle(node).backgroundColor
      const alpha = Number(value.match(/[\\d.]+/g)?.[3] ?? 1)
      if (alpha > 0.95) return value
    }
    return getComputedStyle(document.body).backgroundColor
  }
  const nativeControls = [...muted.querySelectorAll('input[data-hover-native], select[data-hover-native], textarea[data-hover-native]')]
  const tagSurfaces = [...document.querySelectorAll('.gen-tags')]
  if (nativeControls.length !== 3 || tagSurfaces.length !== 2) throw Error('control fixture did not render every state')

  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme
    await nextTick()
    for (const control of nativeControls) {
      const value = ratio(getComputedStyle(control).borderTopColor, background(control))
      if (value < 3) throw Error(theme + ' ' + control.tagName.toLowerCase() + ' muted boundary is ' + value.toFixed(2) + ':1')
    }
    const normal = tagSurfaces[0], invalid = tagSurfaces[1]
    const normalRatio = ratio(getComputedStyle(normal).borderTopColor, background(normal))
    if (normalRatio < 3) throw Error(theme + ' GenUI tag boundary is ' + normalRatio.toFixed(2) + ':1')
    if (getComputedStyle(invalid).borderTopColor === getComputedStyle(normal).borderTopColor) {
      throw Error(theme + ' GenUI tag error border was overwritten')
    }
  }

  document.documentElement.dataset.theme = 'light'
  await nextTick()
  const tagNormal = tagSurfaces[0]
  const tagDefault = getComputedStyle(tagNormal).borderTopColor
  tagNormal.querySelector('input').focus()
  await nextTick()
  if (getComputedStyle(tagNormal).borderTopColor === tagDefault) throw Error('GenUI tag focus-within did not strengthen its boundary')

  const error = document.querySelector('#semantic-error')
  if (getComputedStyle(error).borderTopColor !== 'rgb(180, 35, 24)') throw Error('aria-invalid control border was overwritten')
  const disabled = document.querySelector('#semantic-disabled')
  if (!disabled.disabled || getComputedStyle(disabled).borderTopColor === getComputedStyle(nativeControls[0]).borderTopColor) {
    throw Error('disabled control lost its exempt state')
  }

  document.activeElement?.blur()
  await nextTick()
  document.body.dataset.phase = 'hover-ready'
  await waitFor(() => document.body.dataset.hoverForced === 'true', 'hover state was not forced')
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme
    await nextTick()
    const probe = document.createElement('span')
    probe.style.color = 'var(--control-border-hover)'
    document.body.append(probe)
    const expected = getComputedStyle(probe).color
    probe.remove()
    for (const element of [...nativeControls, tagNormal]) {
      const style = getComputedStyle(element)
      if (rgb(style.borderTopColor).join() !== rgb(expected).join()) {
        throw Error(theme + ' hover did not use --control-border-hover for ' + element.tagName.toLowerCase())
      }
      const value = ratio(style.borderTopColor, background(element))
      if (value < 3) throw Error(theme + ' hover boundary is ' + value.toFixed(2) + ':1')
    }
  }
  document.body.dataset.result = 'passed'
`, 1440, {
  hoverSelectors: [
    'input[data-hover-native]',
    'select[data-hover-native]',
    'textarea[data-hover-native]',
    '.gen-tags:not([aria-invalid="true"])',
  ],
  hoverSignal: true,
}))

test('visual review: cron empty action respects a disabled cron capability', options, () => checkView(`
  import { createApp } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import CronPage from '/src/pages/CronPage.vue'
  import { state } from '/src/stores/app.js'

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, features: { cron: false },
    crons: [], cronsLoading: false, cronNote: '', cronNoteWarn: false,
  })
  createApp(CronPage).mount('#app')
  await waitFor(() => document.querySelector('.cron .empty'), 'cron empty state did not render')
  const action = Array.from(document.querySelectorAll('button')).find(button => button.textContent.includes('新建定时任务'))
  if (!action) throw Error('cron empty action did not render')
  if (!action.disabled) throw Error('cron empty action is enabled while the capability is off')
  document.body.dataset.result = 'passed'
`, 500))

test('visual review: narrow audit details wrap long field values', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AdminPage from '/src/pages/AdminPage.vue'
  import { state } from '/src/stores/app.js'

  const before = { description: 'a'.repeat(260) }
  const after = { description: 'b'.repeat(260) }
  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, account: { username: 'admin', role: 'admin' }, features: {},
    adminTab: 'audit', adminAuditMode: 'operations',
    adminAuditLoaded: { operations: true, taskRuns: false, settings: false },
    adminAuditLoading: { operations: false, taskRuns: false, settings: false },
    adminAuditTotal: { operations: 1, taskRuns: 0, settings: 0 },
    adminAuditItems: {
      operations: [{ id: 'op-1', createdAt: '2026-12-26T00:00:00Z', operatorName: '管理员', action: 'role_change', objectType: 'account_role', objectName: '测试账号', result: 'success' }],
      taskRuns: [], settings: [],
    },
    adminAuditOpen: 'operations:op-1',
    adminAuditDetail: { operations: { 'op-1': { before, after } }, taskRuns: {}, settings: {} },
  })
  createApp(AdminPage).mount('#app')
  await nextTick(); await nextTick()
  const cell = Array.from(document.querySelectorAll('.audit-diff td')).find(item => item.textContent.includes('aaaaaaaa'))
  if (!cell) throw Error('expanded audit diff did not render')
  const range = document.createRange()
  range.selectNodeContents(cell)
  const tops = new Set(Array.from(range.getClientRects()).filter(rect => rect.width > 1).map(rect => Math.round(rect.top)))
  if (tops.size < 2) throw Error('long audit detail stayed on one line at 390px')
  if (document.documentElement.scrollWidth > innerWidth) throw Error('audit page overflows the 390px viewport')
  document.body.dataset.result = 'passed'
`, 390))

async function checkView(fixture, width = 800, interaction = null) {
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(path.join(os.tmpdir(), 'web-ui-'))
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'web-ui-cache-'))
  const port = await freePort()
  const debugPort = await freePort()
  const server = await createServer({
    root: 'web',
    cacheDir,
    optimizeDeps: { noDiscovery: true },
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false, ws: false },
    plugins: [{
      name: 'fixture',
      resolveId(id) { if (id === '/web-ui-test.js') return '\0web-ui-test.js' },
      load(id) { if (id === '\0web-ui-test.js') return fixtureHelpers + fixture },
      configureServer(s) {
        s.middlewares.use('/web-ui-fixture', (_req, res) => {
          res.setHeader('Content-Type', 'text/html')
          res.end('<meta charset="utf-8"><script>addEventListener("error",e=>document.body.dataset.error=e.message);addEventListener("unhandledrejection",e=>document.body.dataset.error=e.reason?.message||String(e.reason))</script><div id="app"></div><script type="module" src="/web-ui-test.js"></script>')
        })
      },
    }],
  })
  let launched
  let url
  try {
    await server.listen()
    launched = await launchChrome(browser, { debugPort, profile })
    const { cdp } = launched
    await setViewport(cdp, width, 844)
    url = `http://127.0.0.1:${server.httpServer.address().port}/web-ui-fixture`
    await cdp.send('Page.navigate', { url })

    if (interaction?.hoverSelector || interaction?.hoverSelectors) {
      await waitForBrowser(cdp, state => state.phase === 'hover-ready', 'fixture did not become hover-ready')
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
      const documentNode = await cdp.send('DOM.getDocument', { depth: -1 })
      for (const selector of interaction.hoverSelectors || [interaction.hoverSelector]) {
        const { nodeId } = await cdp.send('DOM.querySelector', {
          nodeId: documentNode.root.nodeId,
          selector,
        })
        if (!nodeId) throw new Error(`hover target not found: ${selector}`)
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
      }
      await delay(50)
      if (interaction.hoverSignal) await evaluate(cdp, "document.body.dataset.hoverForced = 'true'")
      else if (interaction.afterHover) await evaluate(cdp, interaction.afterHover, true)
    }

    const state = await waitForBrowser(cdp, state => state.result === 'passed' || state.error, 'fixture timed out')
    if (state.error) throw new Error(`Fixture failed:\n${state.error}`)
    if (state.width !== width) throw new Error(`CDP viewport mismatch: expected ${width}, got ${state.width}`)
  } catch (error) {
    const stderr = launched?.stderr() || ''
    error.message += `\nurl: ${url || '(not navigated)'}\nChromium stderr:\n${stderr.slice(-4000)}`
    throw error
  } finally {
    await closeChrome(launched || {})
    await closeServer(server)
    await rm(profile, { recursive: true, force: true })
    await rm(cacheDir, { recursive: true, force: true })
  }
}

async function waitForBrowser(cdp, predicate, message) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    const state = await evaluate(cdp, `({
      width: innerWidth,
      result: document.body?.dataset?.result || '',
      error: document.body?.dataset?.error || '',
      phase: document.body?.dataset?.phase || '',
    })`)
    if (state.error) return state
    if (predicate(state)) return state
    await delay(25)
  }
  throw new Error(message)
}
