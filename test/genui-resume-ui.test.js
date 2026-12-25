// CHROME_BIN=/path/to/chrome node --test test/genui-resume-ui.test.js
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createTcpServer } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const freePort = () => new Promise((resolve, reject) => {
  const socket = createTcpServer()
  socket.once('error', reject)
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address()
    socket.close(error => error ? reject(error) : resolve(port))
  })
})

const fixture = String.raw`
import { createApp, nextTick } from 'vue'
import ChatPage from '/src/pages/ChatPage.vue'
import { state } from '/src/stores/state.js'
import { toTurns } from '/src/stores/sessions.js'
import { resumeActiveRun } from '/src/stores/chat.js'
import { loadModels } from '/src/stores/models.js'
import { buildInteraction } from '@genui/catalog.js'
import '/src/assets/tokens.css'

function card(id) {
  const { genui } = buildInteraction({
    interactionId: id, kind: 'artifact-config', title: '作品 ' + id,
    fields: [{ name: 'topic', type: 'string', label: '主题', required: true, default: id + ' 默认值' }],
  })
  return { toolName: 'render_ui', genui: { ...genui, status: 'pending' } }
}
const a = card('A'), b = card('B'), answers = []
const history = Array.from({ length: 400 }, () => ({ role: 'user', text: '历史' }))
const messages = (...toolCalls) => [{ role: 'assistant', toolCalls }, ...history]
window.fetch = async (url, options) => {
  if (url.startsWith('/v1/models')) return Response.json({ user: { username: 'dev' }, models: [{ id: 'test' }], faux: false, fauxModelId: null })
  if (url.includes('/runs/')) return new Response('event: error\ndata: {"genuiOutcome":"rolled_back","interactionId":"A"}\n\n')
  if (url.endsWith('/sessions/window')) return Response.json({ messages: messages(a, b) })
  if (url.endsWith('/chat/stream')) {
    answers.push(JSON.parse(options.body).genuiAnswer)
    return Response.json({ message: '稍后重试', details: { code: 'run_busy' } }, { status: 409 })
  }
  return Response.json({ sessions: [] })
}
const inputs = () => [...document.querySelectorAll('.gen-form-card input')]
const check = (ok, message) => { if (!ok) throw Error(message) }
async function until(ready, message) {
  for (let i = 0; i < 100 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 20))
  check(ready(), message)
}
try {
  state.activeKey = 'window'
  state.turns = toTurns(messages(b))
  await loadModels()
  createApp(ChatPage).mount('#app')
  await until(() => inputs().length === 1, 'B 未挂载')
  const draft = inputs()[0]
  check(draft.value === 'B 默认值', 'B 初值错误')
  draft.value = 'B 草稿'
  draft.dispatchEvent(new Event('input'))
  await nextTick()
  await resumeActiveRun({ runId: 'r', sessionKey: 'window' })
  await until(() => inputs().length === 2, '回滚未补回 A')
  check(inputs()[0].value === 'A 默认值' && inputs()[1] === draft && draft.value === 'B 草稿', '头插轮次后草稿错位')
  // 同轮内前插其他块也不能重建 B 的渲染器。
  state.turns[1].blocks.unshift({ type: 'text', text: '作品配置' })
  await nextTick()
  check(inputs()[1] === draft && draft.value === 'B 草稿', '块位置变化丢失草稿')
  for (const form of document.querySelectorAll('.gen-form-card')) {
    form.querySelector('.primary-btn').click()
    await until(() => form.querySelector('.gen-notice')?.textContent.includes('稍后重试'), '409 未保留表单')
  }
  check(answers.length === 2 && answers[0].interactionId === 'A' && answers[0].values.topic === 'A 默认值' &&
    answers[1].interactionId === 'B' && answers[1].values.topic === 'B 草稿', JSON.stringify(answers))
  check(inputs()[1] === draft && draft.value === 'B 草稿', '409 丢失草稿')
  document.body.dataset.result = 'passed'
} catch (error) { document.body.dataset.error = error.message }
`

test('超窗作品 A 回滚补回，B 保留草稿，两张卡按各自的交互提交', { skip: !process.env.CHROME_BIN }, async () => {
  const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(join(tmpdir(), 'genui-resume-'))
  const port = await freePort()
  const server = await createServer({ root: 'web', cacheDir: join(profile, 'vite-cache'), optimizeDeps: { noDiscovery: true }, server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, plugins: [{
    name: 'genui-resume',
    resolveId(id) { if (id === '/resume-test.js') return '\0resume-test.js' },
    load(id) { if (id === '\0resume-test.js') return fixture },
    configureServer(s) {
      s.middlewares.use('/resume-fixture', (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end('<meta charset="utf-8"><div id="app"></div><script type="module" src="/resume-test.js"></script>')
      })
    },
  }] })
  try {
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/resume-fixture`
    const { stdout } = await promisify(execFile)(process.env.CHROME_BIN, [
      '--headless', '--disable-gpu', `--user-data-dir=${profile}`, '--virtual-time-budget=10000', '--dump-dom', url,
    ], { timeout: 45000, maxBuffer: 4 * 1024 * 1024 })
    assert.match(stdout.match(/<body[^>]*>/)?.[0] || stdout.slice(0, 500), /data-result="passed"/)
  } finally {
    await server.close()
    await rm(profile, { recursive: true, force: true })
  }
})
