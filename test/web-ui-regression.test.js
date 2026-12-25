// Optional real-browser regressions for responsive chat chrome and dialog failures.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
const options = { skip: !process.env.CHROME_BIN }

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
  document.querySelector('#app').style.width = '390px'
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
  document.body.dataset.result = 'passed'
`, 500))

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
  await new Promise(resolve => setTimeout(resolve, 50)); await nextTick()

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
  await new Promise(resolve => setTimeout(resolve, 50)); await nextTick()
  if (dialog.open || calls !== 2) throw Error('successful submission did not close the dialog')
  if (document.activeElement !== trigger) throw Error('successful close did not restore focus')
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
  await nextTick(); await new Promise(resolve => setTimeout(resolve, 250))

  let sidebar = document.querySelector('#app-sidebar')
  let visibleButtons = [...sidebar.querySelectorAll('button')].filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  if (getComputedStyle(sidebar).visibility !== 'hidden' || visibleButtons.length) throw Error('closed collapsed sidebar remains focusable')

  state.mobileSidebarOpen = true
  await nextTick(); await new Promise(resolve => setTimeout(resolve, 500))
  sidebarRef.value.focusInitial()
  sidebar = document.querySelector('#app-sidebar')
  if (getComputedStyle(sidebar).visibility !== 'visible' || !sidebar.contains(document.activeElement)) throw Error('open sidebar did not receive focus: ' + JSON.stringify({ className: sidebar.parentElement.className, visibility: getComputedStyle(sidebar).visibility, active: document.activeElement?.outerHTML?.slice(0, 100) }))
  if (document.activeElement.getAttribute('aria-label') !== '关闭会话列表') throw Error('focus did not land on the close control')
  document.body.dataset.result = 'passed'
`, 500))

test('app drawer traps focus and X returns it to the mobile trigger', options, () => checkView(`
  import { createApp } from 'vue'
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
  api.models = async () => ({ faux: false, fauxModelId: null, models: [{ id: 'model', name: '模型' }], user: { username: 'ui-tester' } })
  api.skills = async () => ({ skills: [], usable: true })
  api.menu = async () => ({ items: [] })
  api.listSessions = async () => ({ sessions: [], nextCursor: '', hasMore: false })
  createApp(App).mount('#app')

  for (let i = 0; i < 40 && !document.querySelector('.mobile-nav-btn'); i++) await new Promise(resolve => setTimeout(resolve, 50))
  const trigger = document.querySelector('.mobile-nav-btn')
  if (!trigger) throw Error('mobile app shell did not boot: ' + state.loginError + ' / ' + state.banner)
  trigger.click()
  await new Promise(resolve => setTimeout(resolve, 50))

  const sidebar = document.querySelector('#app-sidebar')
  if (!sidebar?.contains(document.activeElement) || document.body.style.overflow !== 'hidden') throw Error('drawer did not open modally')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
  if (!sidebar.contains(document.activeElement)) throw Error('drawer focus escaped on Shift+Tab')

  sidebar.querySelector('.brand .icon-btn').click()
  await new Promise(resolve => setTimeout(resolve, 50))
  if (document.querySelector('.layout').classList.contains('mobile-sidebar-open')) throw Error('X did not close drawer')
  if (document.activeElement !== trigger) throw Error('X did not restore focus to the mobile trigger')
  if (document.body.style.overflow !== '') throw Error('body scroll lock was not restored')
  document.body.dataset.result = 'passed'
`, 500, 30000))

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
  createApp(App).mount('#app')

  for (let i = 0; i < 40 && (!document.querySelector('.mobile-nav-btn') || !state.booted || !state.models.length); i++) await new Promise(resolve => setTimeout(resolve, 50))
  if (!document.querySelector('.mobile-nav-btn') || !state.booted || !state.models.length) throw Error('768px app shell did not boot: ' + state.loginError + ' / ' + state.banner)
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
  document.body.dataset.result = 'passed'
`, 768, 30000))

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
  await new Promise(resolve => setTimeout(resolve, 50)); await nextTick()
  if (!document.querySelector('[role=alert]')) throw Error('catalog failure is not visible')
  document.querySelector('.retry').click()
  await new Promise(resolve => setTimeout(resolve, 50)); await nextTick()
  if (document.querySelector('[role=alert]') || !document.querySelector('input[type=checkbox]') || calls !== 2) throw Error('catalog retry did not recover')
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

async function checkView(fixture, width = 800, virtualTimeBudget = 10000) {
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(path.join(os.tmpdir(), 'web-ui-'))
  const server = await createServer({ root: 'web', server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'fixture', resolveId(id) { if (id === '/web-ui-test.js') return '\0web-ui-test.js' }, load(id) { if (id === '\0web-ui-test.js') return fixture }, configureServer(s) { s.middlewares.use('/web-ui-fixture', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<meta charset="utf-8"><script>addEventListener("error",e=>document.body.dataset.error=e.message);addEventListener("unhandledrejection",e=>document.body.dataset.error=e.reason?.message||String(e.reason))</script><div id="app"></div><script type="module" src="/web-ui-test.js"></script>') }) } }] })
  try {
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/web-ui-fixture`
    const { stdout } = await promisify(execFile)(process.env.CHROME_BIN, ['--headless', '--disable-gpu', '--no-sandbox', `--user-data-dir=${profile}`, `--window-size=${width},844`, '--force-device-scale-factor=1', `--virtual-time-budget=${virtualTimeBudget}`, '--dump-dom', url], { timeout: 45000 })
    const body = stdout.match(/<body[^>]*>/)?.[0] || '<body>'
    assert.match(body, /data-result="passed"/)
  } finally {
    await server.close()
    await rm(profile, { recursive: true, force: true })
  }
}
