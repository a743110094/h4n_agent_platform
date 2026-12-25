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
  import { state } from '/src/stores/app.js'

  state.authReady = true
  state.booted = true
  state.needLogin = false
  state.features = { artifacts: true }
  state.models = [{ id: 'model-long', name: '一个很长但仍然需要可用的模型名称' }]
  state.modelId = 'model-long'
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
  const headRect = head.getBoundingClientRect(), actionsRect = actions.getBoundingClientRect()
  if (head.scrollWidth > head.clientWidth || actions.scrollWidth > actions.clientWidth) throw Error('chat header overflows')
  if (title.getBoundingClientRect().width <= 0) throw Error('title collapsed to zero width')
  if (actionsRect.right > headRect.right + 1 || actionsRect.bottom > headRect.bottom + 1) throw Error('actions clipped by header')
  document.body.dataset.result = 'passed'
`, 500))

test('create-agent failure stays in the dialog as a visible alert', options, () => checkView(`
  import { createApp, h, nextTick, ref } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import Dialog from '/src/components/CreateAgentDialog.vue'
  import { api } from '/src/lib/api.js'

  let rejectCreate
  api.createAgent = () => new Promise((_, reject) => { rejectCreate = reject })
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
  await nextTick()

  if (!dialog.open || !dialog.querySelector('.close-btn').disabled) throw Error('busy dialog is closable')
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  if (!dialog.open) throw Error('cancel closed a busy dialog')
  rejectCreate(new Error('服务端拒绝了创建请求'))
  await new Promise(resolve => setTimeout(resolve, 50)); await nextTick()

  const alert = dialog.querySelector('[role=alert]')
  if (!dialog.open || !alert?.textContent.includes('服务端拒绝了创建请求')) throw Error('dialog error is not visible: ' + dialog.innerText)
  if (dialog.querySelector('.close-btn').disabled) throw Error('dialog stayed busy after failure')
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
  await nextTick(); await nextTick(); await new Promise(resolve => setTimeout(resolve, 50))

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

async function checkView(fixture, width = 800) {
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(path.join(os.tmpdir(), 'web-ui-'))
  const server = await createServer({ root: 'web', server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'fixture', resolveId(id) { if (id === '/web-ui-test.js') return '\0web-ui-test.js' }, load(id) { if (id === '\0web-ui-test.js') return fixture }, configureServer(s) { s.middlewares.use('/web-ui-fixture', (_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<meta charset="utf-8"><script>addEventListener("error",e=>document.body.dataset.error=e.message);addEventListener("unhandledrejection",e=>document.body.dataset.error=e.reason?.message||String(e.reason))</script><div id="app"></div><script type="module" src="/web-ui-test.js"></script>') }) } }] })
  try {
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/web-ui-fixture`
    const { stdout } = await promisify(execFile)(process.env.CHROME_BIN, ['--headless', '--disable-gpu', '--no-sandbox', `--user-data-dir=${profile}`, `--window-size=${width},844`, '--force-device-scale-factor=1', '--virtual-time-budget=10000', '--dump-dom', url], { timeout: 30000 })
    const body = stdout.match(/<body[^>]*>/)?.[0] || '<body>'
    assert.match(body, /data-result="passed"/)
  } finally {
    await server.close()
    await rm(profile, { recursive: true, force: true })
  }
}
