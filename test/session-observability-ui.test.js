// Optional real-browser smoke test (set CHROME_BIN to a Chromium executable).
import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer as createTcpServer } from 'node:net'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
const options = { skip: !process.env.CHROME_BIN }
const freePort = () => new Promise((resolve, reject) => {
  const socket = createTcpServer()
  socket.once('error', reject)
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address()
    socket.close(error => error ? reject(error) : resolve(port))
  })
})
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
test('chat observation refreshes, expands runs independently and resets on session switch', options, () => checkView(`
  import { createApp, h, ref, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import View from '/src/components/SessionObservability.vue'
  import { api } from '/src/lib/api.js'

  const key = ref('first'), calls = []
  api.sessionObservability = async sessionKey => ({
    summary: { covered: 2, runs: 3 },
    runs: (sessionKey === 'first' ? ['one', 'two', 'three'] : ['other']).map(runId => ({ runId, startedAt: new Date() })),
    latestRun: sessionKey === 'first'
      ? { runId: 'newest', status: 'failed', startedAt: new Date() }
      : { runId: 'other', status: 'ok', startedAt: new Date() },
  })
  api.runDiagnostics = async runId => (calls.push(runId), { events: [], run: { runId }, usage: null })
  createApp({ render: () => h('header', { style: 'position:relative;width:300px;height:40px' }, [
    h(View, { key: key.value, sessionKey: key.value }),
  ]) }).mount('#app')

  const button = text => [...document.querySelectorAll('button')].find(node => node.textContent.includes(text))
  const click = async text => { button(text).click(); await nextTick(); await nextTick() }
  await click('会话观测')
  document.querySelector('[title="刷新"]').click()
  await waitFor(() => button('第 3 轮') && document.body.innerText.includes('2 / 3') && document.querySelector('.kpi:nth-child(4)').innerText.includes('失败'), 'initial observation failed')

  const tabs = [...document.querySelectorAll('.view-tabs [role=tab]')]
  tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
  await waitFor(() => tabs[1].getAttribute('aria-selected') === 'true' && document.activeElement === tabs[1], 'tab keyboard navigation')

  const heatRows = [...document.querySelectorAll('.heatmap tbody tr')]
  heatRows[0].focus()
  if (heatRows.map(row => row.tabIndex).join() !== '0,-1,-1') throw Error('heatmap roving tabindex is incorrect')
  heatRows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
  await waitFor(() => document.activeElement === heatRows[1] && heatRows[1].getAttribute('aria-selected') === 'true' && heatRows.map(row => row.tabIndex).join() === '-1,0,-1', 'heatmap ArrowDown navigation failed')
  heatRows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
  await waitFor(() => document.activeElement === heatRows[0] && heatRows[0].getAttribute('aria-selected') === 'true', 'heatmap ArrowUp navigation failed')
  heatRows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
  await waitFor(() => document.activeElement === heatRows[2] && heatRows[2].getAttribute('aria-selected') === 'true', 'heatmap End navigation failed')
  heatRows[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
  await waitFor(() => document.activeElement === heatRows[0] && heatRows[0].getAttribute('aria-selected') === 'true', 'heatmap Home navigation failed')
  heatRows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await waitFor(() => heatRows[0].getAttribute('aria-selected') === 'true' && button('查看第'), 'heatmap keyboard selection failed')
  await nextTick()
  calls.length = 0

  tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
  await waitFor(() => tabs[0].getAttribute('aria-selected') === 'true' && document.activeElement === tabs[0], 'tab keyboard reverse navigation')
  const rounds = [...document.querySelectorAll('.recorder .round-toggle')]
  rounds[0].click()
  await waitFor(() => calls.length === 1 && calls[0] === 'one' && document.querySelectorAll('.recorder .diagnostics').length === 1, 'first run did not expand independently: ' + JSON.stringify(calls))
  rounds[1].click()
  await waitFor(() => calls.length === 2 && calls.join() === 'one,two' && document.querySelectorAll('.recorder .diagnostics').length === 2, 'run expansion failed: ' + JSON.stringify({ calls, diagnostics: document.querySelectorAll('.diagnostics').length }))
  const filter = [...document.querySelectorAll('.recorder .filters button')].find(node => node.textContent === '错误')
  filter.click()
  await waitFor(() => document.body.innerText.includes('当前已加载事件中无匹配'), 'filter scope copy')
  ;[...document.querySelectorAll('.recorder .filters button')].find(node => node.textContent === '全部').click()
  await nextTick()

  const dialog = document.querySelector('#session-observe')
  if (Math.abs(dialog.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom) > 1) throw Error('panel not flush with chat header')
  const colors = []
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme
    colors.push(getComputedStyle(dialog).backgroundColor)
    if (dialog.scrollWidth > dialog.clientWidth || getComputedStyle(document.querySelector('.metrics')).gridTemplateColumns.split(' ').length !== 2) throw Error('theme layout failed')
    const header = document.querySelector('.round-toggle')
    if (Math.abs(header.getBoundingClientRect().bottom - header.nextElementSibling.getBoundingClientRect().top) > 1) throw Error('round layout failed')
  }
  if (colors[0] === colors[1]) throw Error('theme colors identical')
  key.value = 'second'
  await nextTick()
  await click('会话观测')
  await waitFor(() => button('第 1 轮') && !button('第 2 轮') && !document.querySelector('.diagnostics'), 'session reset failed')
  document.body.dataset.result = 'passed'
`))

test('observability never restores body overflow it does not own', options, () => checkView(`
  import { createApp, h, nextTick, ref } from 'vue'
  import '/src/assets/tokens.css'
  import View from '/src/components/SessionObservability.vue'
  import { api } from '/src/lib/api.js'

  api.sessionObservability = async () => ({
    summary: { covered: 1, runs: 1 },
    runs: [{ runId: 'run-1', status: 'completed', startedAt: new Date() }],
    eventCounts: { 'run-1': { usage: 1 } },
    latestRun: { runId: 'run-1', status: 'completed', startedAt: new Date() },
  })
  const visible = ref(true)
  let app
  document.body.style.overflow = 'scroll'
  app = createApp({ render: () => visible.value ? h(View, { sessionKey: 'owned-overflow' }) : h('div') })
  app.mount('#app')
  await nextTick()
  visible.value = false
  await nextTick()
  if (document.body.style.overflow !== 'scroll') throw Error('unopened observability overwrote external body overflow')

  visible.value = true
  await nextTick()
  document.querySelector('[aria-label="会话观测"]').click()
  await waitFor(() => document.querySelector('[data-workbench-open]'), 'observability did not load')
  document.querySelector('[data-workbench-open]').click()
  await waitFor(() => document.querySelector('#session-workbench')?.open && document.body.style.overflow === 'hidden', 'observability did not acquire body overflow')
  app.unmount()
  await nextTick()
  if (document.body.style.overflow !== 'scroll') throw Error('observability did not restore owned body overflow')
  document.body.dataset.result = 'passed'
`))

test('admin lookup isolates runs, restarts the same ID and retries a failed page without losing events', options, () => checkView(`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import Panel from '/src/modules/admin/DiagnosticsPanel.vue'
  import { api } from '/src/lib/api.js'
  let resolveFirst, requests = 0, fail = true
  api.runDiagnostics = async (runId, admin, after) => {
    if (!admin) throw Error('wrong scope')
    requests++
    const run = { runId, status: 'error', errorCode: 'TIMEOUT', traceId: 't'.repeat(100), startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:02Z' }
    if (runId === 'old') return new Promise(resolve => { resolveFirst = () => resolve({run, events: [], nextCursor: null}) })
    if (after === '1' && fail) { fail = false; throw Error('offline') }
    const event = { seq: after ? '2' : '1', eventType: after ? 'error' : 'usage', occurredAt: run.startedAt, source: 'sdk', details: { input: 0 } }
    return { run, events: [event], usage: requests > 4 ? null : {input: 0, output: 1250, cacheRead: 0}, nextCursor: after ? null : '1' }
  }
  const root = document.querySelector('#app')
  root.style.width = '320px'
  createApp(Panel).mount(root)
  const input = root.querySelector('input')
  const check = (ok, message) => { if (!ok) { document.body.dataset.error = message; throw Error(message) } }
  const submit = async value => {
    input.value = value
    input.dispatchEvent(new Event('input'))
    await nextTick()
    root.querySelector('button').click()
    await nextTick(); await nextTick()
  }
  const more = async label => {
    const button = [...root.querySelectorAll('button')].find(b => b.textContent === label)
    button.click(); await nextTick(); await nextTick()
  }
  await submit('   ')
  check(requests === 0, 'blank submitted')
  await submit('old'); await submit(' new '); resolveFirst(); await nextTick(); await nextTick()
  check(root.innerText.includes('new') && !root.innerText.includes('old'), 'late response')
  check([...root.querySelectorAll('dd')].map(el => el.textContent).join('|') === '2.0 秒|0|1,250|0', 'totals')
  await more('加载更多事件')
  check(root.querySelectorAll('li').length === 1 && root.querySelector('[role=alert]'), 'page lost')
  await more('重试')
  check(root.querySelectorAll('li').length === 2 && root.innerText.includes('运行错误'), 'retry')
  root.querySelector('summary').click()
  check(root.innerText.includes('"input": 0') && root.scrollWidth <= root.clientWidth, 'narrow details')
  await submit('new')
  check(root.querySelectorAll('li').length === 1 && root.innerText.includes('未采集'), 'refresh')
  document.body.dataset.result = 'passed'
`))

async function checkView(fixture) {
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(path.join(os.tmpdir(), 'session-ui-'))
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'session-ui-cache-'))
  const port = await freePort()
  const server = await createServer({
    root: 'web',
    cacheDir,
    optimizeDeps: { noDiscovery: true },
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
    plugins: [{
      name: 'fixture',
      resolveId(id) { if (id === '/observation-test.js') return '\0observation-test.js' },
      load(id) { if (id === '\0observation-test.js') return fixtureHelpers + fixture },
      configureServer(s) {
        s.middlewares.use('/observation-fixture', (_req, res) => {
          res.setHeader('Content-Type', 'text/html')
          res.end('<meta charset="utf-8"><script>addEventListener("error",e=>document.body.dataset.error=e.message);addEventListener("unhandledrejection",e=>document.body.dataset.error=e.reason?.message||String(e.reason))</script><div id="app"></div><script type="module" src="/observation-test.js"></script>')
        })
      },
    }],
  })
  try {
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/observation-fixture`
    let result
    try {
      result = await promisify(execFile)(process.env.CHROME_BIN, ['--headless', '--disable-gpu', `--user-data-dir=${profile}`, '--virtual-time-budget=10000', '--dump-dom', url], { timeout: 30000 })
    } catch (error) {
      throw new Error(`Chrome fixture failed for ${url}\nstderr:\n${error.stderr || ''}\nstdout:\n${String(error.stdout || '').slice(0, 4000)}`, { cause: error })
    }
    const body = result.stdout.match(/<body[^>]*>/)?.[0] || '<body>'
    if (!/data-result="passed"/.test(body)) {
      throw new Error(`Fixture did not pass\nurl: ${url}\nbody: ${body}\nstderr:\n${result.stderr || ''}\nstdout:\n${result.stdout.slice(0, 4000)}`)
    }
  } finally {
    await server.close()
    await rm(profile, { recursive: true, force: true })
    await rm(cacheDir, { recursive: true, force: true })
  }
}
