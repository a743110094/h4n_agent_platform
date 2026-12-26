#!/usr/bin/env node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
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
} from '../test/support/chrome-cdp.js'

const argv = globalThis.process.argv.slice(2)
const option = name => {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : ''
}

const repoRoot = path.resolve(option('--root') || globalThis.process.cwd())
const webRoot = path.join(repoRoot, 'web')
const outputDir = path.resolve(option('--output') || path.join(repoRoot, 'visual-evidence'))
const requireWeb = createRequire(path.join(webRoot, 'package.json'))
const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
const browser = await findBrowser()
if (!browser) throw new Error('No Chromium/Chrome executable is available')

const fixture = String.raw`
  import { createApp, h, nextTick } from 'vue'
  import { StateProvider } from '@json-render/vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import '/src/modules/genui/genui.css'
  import ArtifactsPage from '/src/pages/ArtifactsPage.vue'
  import MarketPage from '/src/pages/MarketPage.vue'
  import AdminPage from '/src/pages/AdminPage.vue'
  import ConnectorsPage from '/src/pages/ConnectorsPage.vue'
  import MemoryPage from '/src/pages/MemoryPage.vue'
  import CronPage from '/src/pages/CronPage.vue'
  import SkillsPage from '/src/pages/SkillsPage.vue'
  import GenTagInput from '/src/modules/genui/components/GenTagInput.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  const waitFor = async (predicate, message) => {
    const deadline = performance.now() + 8000
    while (performance.now() < deadline) {
      try { const value = predicate(); if (value) return value } catch {}
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw Error(message)
  }

  const params = new URLSearchParams(location.search)
  const caseName = params.get('case')
  const nonce = params.get('nonce') || ''
  const theme = params.get('theme') || 'light'
  const style = document.createElement('style')
  style.textContent = '*{transition:none!important;animation:none!important}'
  document.head.append(style)
  document.documentElement.dataset.theme = theme

  api.getMcpCatalog = async () => ({ servers: [] })
  api.getMemory = async () => ({ content: '', revision: 'r1', count: 0 })
  api.listCrons = async () => ({ crons: [], scheduler: { running: true, credentialMode: 'platform' } })
  api.skills = async () => ({ skills: [], usable: true })

  Object.assign(state, {
    authReady: true, booted: true, needLogin: false, sidebarCollapsed: false, theme,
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

  const pages = { artifacts: ArtifactsPage, market: MarketPage, admin: AdminPage, connectors: ConnectorsPage, memory: MemoryPage, cron: CronPage, skills: SkillsPage }
  if (caseName === 'tags') {
    createApp({
      render: () => h(StateProvider, { initialState: {} }, {
        default: () => h('div', { style: 'width:520px;padding:24px' }, [
          h(GenTagInput, { label: '标签', value: ['设计', '前端'], binding: 'tags' }),
        ]),
      }),
    }).mount('#app')
  } else {
    const Page = pages[caseName]
    if (!Page) throw Error('unknown evidence case: ' + caseName)
    createApp(Page).mount('#app')
  }

  await nextTick(); await nextTick()
  const sourceSelector = caseName === 'tags' ? '.gen-tags' : '.search'
  const source = await waitFor(() => document.querySelector(sourceSelector), sourceSelector + ' did not render')
  const target = source.cloneNode(true)
  target.id = 'evidence-target'
  target.style.cssText += ';position:fixed;top:64px;left:64px;z-index:99999;background:var(--background)'
  document.body.append(target)
  document.body.dataset.case = caseName
  document.body.dataset.nonce = nonce
  document.body.dataset.result = 'ready'
`

const profile = await mkdtemp(path.join(os.tmpdir(), 'visual-evidence-profile-'))
const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'visual-evidence-vite-'))
const port = await freePort()
const debugPort = await freePort()
const server = await createServer({
  root: webRoot,
  cacheDir,
  optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, ws: false },
  plugins: [{
    name: 'visual-control-evidence',
    resolveId(id) { if (id === '/visual-evidence.js') return '\0visual-evidence.js' },
    load(id) { if (id === '\0visual-evidence.js') return fixture },
    configureServer(s) {
      s.middlewares.use('/visual-evidence-page', (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end('<meta charset="utf-8"><script>addEventListener("error",e=>document.body.dataset.error=e.message);addEventListener("unhandledrejection",e=>document.body.dataset.error=e.reason?.message||String(e.reason))</script><div id="app"></div><script type="module" src="/visual-evidence.js"></script>')
      })
    },
  }],
})

let launched
try {
  await mkdir(outputDir, { recursive: true })
  await server.listen()
  launched = await launchChrome(browser, { debugPort, profile })
  const { cdp } = launched
  await setViewport(cdp, 1440, 900)
  const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}/visual-evidence-page`
  await cdp.send('Page.navigate', { url: `${baseUrl}?case=artifacts&theme=light&nonce=warmup` })
  await delay(1500)

  const cases = ['artifacts', 'market', 'admin', 'connectors', 'memory', 'cron', 'skills', 'tags']
  for (const caseName of cases) {
    for (const theme of ['light', 'dark']) {
      await capture(cdp, baseUrl, outputDir, caseName, theme, false)
      if (caseName === 'market') await capture(cdp, baseUrl, outputDir, caseName, theme, true)
    }
  }
} finally {
  await closeChrome(launched || {})
  await closeServer(server)
  await rm(profile, { recursive: true, force: true })
  await rm(cacheDir, { recursive: true, force: true })
}

async function capture(cdp, baseUrl, directory, caseName, theme, hover) {
  await setViewport(cdp, 1440, 900)
  const nonce = `${Date.now()}-${Math.random()}`
  await cdp.send('Page.navigate', { url: `${baseUrl}?case=${caseName}&theme=${theme}&nonce=${nonce}` })
  const deadline = Date.now() + 30000
  let found = false
  while (Date.now() < deadline) {
    const ready = await evaluate(cdp, `({
      width: innerWidth,
      result: document.body?.dataset?.result || '',
      caseName: document.body?.dataset?.case || '',
      nonce: document.body?.dataset?.nonce || '',
    })`)
    if (ready.result === 'ready' && ready.caseName === caseName && ready.nonce === nonce) {
      if (ready.width !== 1440) throw new Error(`expected 1440px viewport, got ${ready.width}`)
      found = true
      break
    }
    await delay(25)
  }
  if (!found) {
    const debug = await evaluate(cdp, `({ href: location.href, error: document.body?.dataset?.error || '', body: document.body.innerHTML.slice(0, 1200) })`)
    throw new Error(`fixture did not become ready for ${caseName}/${theme}${hover ? '/hover' : ''}\n${JSON.stringify(debug)}`)
  }

  const selector = '#evidence-target'
  if (hover) {
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const documentNode = await cdp.send('DOM.getDocument', { depth: -1 })
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector })
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
    await delay(50)
  }

  const rect = await evaluate(cdp, `(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    if (!element) return null
    const box = element.getBoundingClientRect()
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
  })()`)
  if (!rect) {
    const debug = await evaluate(cdp, `({ href: location.href, body: document.body.innerHTML.slice(0, 1200) })`)
    throw new Error(`missing ${selector} for ${caseName}/${theme}${hover ? '/hover' : ''}\n${JSON.stringify(debug)}`)
  }
  const x = Math.max(0, rect.left - 24)
  const y = Math.max(0, rect.top - 24)
  const right = Math.min(1440, rect.right + 24)
  const bottom = Math.min(900, rect.bottom + 24)
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
    clip: { x, y, width: right - x, height: bottom - y, scale: 2 },
  })
  const suffix = hover ? '-hover' : ''
  await writeFile(path.join(directory, `${caseName}-${theme}${suffix}.png`), globalThis.Buffer.from(shot.data, 'base64'))
}
