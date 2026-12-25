import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createServer as createTcpServer } from 'node:net'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const requireWeb = createRequire(new globalThis.URL('../package.json', import.meta.url))

const delay = ms => new Promise(resolve => globalThis.setTimeout(resolve, ms))
const posix = globalThis.process?.platform !== 'win32'
const freePort = () => new Promise((resolvePort, reject) => {
  const socket = createTcpServer()
  socket.once('error', reject)
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address()
    socket.close(error => error ? reject(error) : resolvePort(port))
  })
})

function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null) return Promise.resolve(true)
  return new Promise(resolveWait => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timer)
      resolveWait(value)
    }
    const timer = globalThis.setTimeout(() => finish(false), timeoutMs)
    child.once('exit', () => finish(true))
  })
}

function signalBrowserGroup(child, signal) {
  if (!child?.pid) return false
  if (!posix) return child.kill(signal)
  try {
    globalThis.process.kill(-child.pid, signal)
    return true
  } catch (error) {
    if (error?.code === 'ESRCH') return false
    return child.kill(signal)
  }
}

async function waitForBrowserGroup(child, timeoutMs) {
  if (!posix || !child?.pid) return true
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      globalThis.process.kill(-child.pid, 0)
      await delay(25)
    } catch (error) {
      if (error?.code === 'ESRCH') return true
      throw error
    }
  }
  return false
}

async function stopBrowser(child) {
  if (!child) return
  if (!await waitForExit(child, 1000)) signalBrowserGroup(child, 'SIGTERM')
  if (!await waitForExit(child, 2000)) signalBrowserGroup(child, 'SIGKILL')
  if (!posix) return

  // Browser.close can leave helper processes writing the profile after the
  // main process exits. They inherit the detached process group, so close the
  // whole group before deleting the temporary directory.
  signalBrowserGroup(child, 'SIGTERM')
  if (await waitForBrowserGroup(child, 2000)) return
  signalBrowserGroup(child, 'SIGKILL')
  if (!await waitForBrowserGroup(child, 1000)) {
    throw new Error(`Chrome process group ${child.pid} did not exit during test cleanup`)
  }
}

async function closeServer(server) {
  const httpServer = server.httpServer
  httpServer?.closeIdleConnections?.()
  httpServer?.closeAllConnections?.()
  const closing = server.close()
  httpServer?.closeAllConnections?.()
  let timer
  try {
    await Promise.race([
      closing,
      new Promise((_, reject) => {
        timer = globalThis.setTimeout(
          () => reject(new Error('Vite server did not close within 5000ms')),
          5000,
        )
      }),
    ])
  } finally {
    globalThis.clearTimeout(timer)
  }
}

async function findBrowser() {
  const candidates = [
    globalThis.process?.env.CHROME_BIN,
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // Try the next known browser location.
    }
  }
  return ''
}

const fixture = String.raw`
  import { createApp, nextTick } from 'vue'
  import '/src/assets/tokens.css'
  import '/src/assets/base.css'
  import AgentsPage from '/src/pages/AgentsPage.vue'
  import ConnectorsPage from '/src/pages/ConnectorsPage.vue'
  import ArtifactsPage from '/src/pages/ArtifactsPage.vue'
  import MarketPage from '/src/pages/MarketPage.vue'
  import SkillsPage from '/src/pages/SkillsPage.vue'
  import { api } from '/src/lib/api.js'
  import { state } from '/src/stores/app.js'

  const expectedWidth = Number(new URLSearchParams(location.search).get('width'))
  const mountRoot = document.querySelector('#app')
  let activeApp = null
  const check = (condition, message) => { if (!condition) throw Error(message) }
  const tick = () => new Promise(resolve => requestAnimationFrame(() => resolve()))
  const textButton = (text, root = document) => [...root.querySelectorAll('button')]
    .find(button => button.textContent.trim() === text)
  const rect = node => node.getBoundingClientRect()
  const range = values => Math.max(...values) - Math.min(...values)

  async function show(component, props = {}) {
    if (activeApp) {
      activeApp.unmount()
      activeApp = null
    }
    await nextTick()
    const host = document.createElement('div')
    host.style.cssText = 'display:flex;width:100%;height:100vh;min-width:0'
    mountRoot.replaceChildren(host)
    activeApp = createApp(component, props)
    activeApp.mount(host)
    await nextTick()
    await tick()
  }

  async function waitFor(predicate, message) {
    const deadline = performance.now() + 5000
    while (performance.now() < deadline) {
      const value = predicate()
      if (value) return value
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw Error(message)
  }

  function assertRows(cardSelector, footerSelector, label) {
    const cards = [...document.querySelectorAll(cardSelector)]
    const footers = [...document.querySelectorAll(footerSelector)]
    check(cards.length >= 2, label + ': expected at least two cards')
    check(footers.length === cards.length, label + ': every card needs its bottom lane')
    const rows = new Map()
    for (const node of cards) {
      const top = Math.round(rect(node).top)
      rows.set(top, [...(rows.get(top) || []), node])
    }
    for (const row of rows.values()) {
      const heights = row.map(node => rect(node).height)
      check(range(heights) <= 1, label + ': cards in one row have different heights: ' + heights.join(', '))
    }
    if (expectedWidth === 390) {
      check(rows.size === cards.length, label + ': 390px grid did not remain single-column')
    } else {
      check([...rows.values()].some(row => row.length > 1), label + ': viewport did not produce a multi-column row')
    }
    const bottomOffsets = cards.map((node, index) => rect(node).bottom - rect(footers[index]).bottom)
    check(range(bottomOffsets) <= 1, label + ': bottom lanes do not share one baseline: ' + bottomOffsets.join(', '))
    const grid = cards[0].parentElement
    check(grid.scrollWidth <= grid.clientWidth + 1, label + ': card grid overflows horizontally')
    check(cards.every(node => rect(node).right <= innerWidth + 1), label + ': cards extend beyond the viewport')
  }

  function assertRequiredTextVisible(selector, label) {
    for (const node of document.querySelectorAll(selector)) {
      check(node.scrollWidth <= node.clientWidth + 1, label + ': horizontal text is clipped in ' + node.className)
      check(node.scrollHeight <= node.clientHeight + 1, label + ': vertical text is clipped in ' + node.className)
    }
  }

  async function verifyBothThemes(verify) {
    for (const theme of ['light', 'dark']) {
      state.theme = theme
      document.documentElement.dataset.theme = theme
      await nextTick()
      verify(theme)
    }
  }

  async function verifyAgents() {
    state.booted = false
    state.live = false
    state.sidebarCollapsed = false
    state.agentMarketStatus = 'ready'
    state.marketAgents = [
      {
        id: 'market-short', name: '短卡片', author: '平台', description: '一句简介。',
        usageCount: 0, currentVersion: 1,
      },
      {
        id: 'market-long', name: '带策略和任务示例的智能体', author: '业务团队', hot: true,
        featured: true, isNew: true, isMine: true, domain: '业务数据',
        tags: ['查询', '分析', '汇总'], description: '这段简介会占据两行，用来制造同一行卡片正文高度的差异。',
        taskExample: '请查询本周的业务数据并汇总变化，再列出需要继续确认的事项。',
        usageCount: 5, currentVersion: 3,
      },
      {
        id: 'market-mid', name: '另一张卡片', author: '测试用户', description: '只有简介和页脚。',
        usageCount: 2, currentVersion: 2,
      },
    ]
    state.agents = [
      {
        id: 'mine-short', name: '个人短卡片', author: '我', currentVersion: 1,
        resources: { connectors: ['工单'], skills: [], knowledgeBaseIds: [] },
      },
      {
        id: 'mine-long', name: '个人长卡片', author: '我', domain: '运营', tags: ['报表', '协作'],
        description: '个人卡片包含更多简介、标签与配置资源。', taskExample: '生成本周运营摘要。',
        currentVersion: 4,
        resources: {
          connectors: ['工单', '客户', '库存', '物流', '知识库'],
          skills: ['整理', '核对', '汇总'], knowledgeBaseIds: ['one', 'two', 'three', 'four'],
        },
      },
      {
        id: 'mine-mid', name: '个人另一张卡片', author: '我', currentVersion: 2,
        resources: { connectors: [], skills: ['查询'], knowledgeBaseIds: [] },
      },
    ]

    await show(AgentsPage)
    const marketCards = [...document.querySelectorAll('.cards > article')]
    check(marketCards.length === 3, 'agent market did not render all cards')
    const more = textButton('更多操作', marketCards[0])
    more.click()
    await nextTick()
    const popover = marketCards[0].querySelector('.menu-popover')
    check(popover && rect(popover).width > 0, 'agent action menu did not open')
    check(getComputedStyle(marketCards[0]).overflow !== 'hidden', 'agent action menu can be clipped by its card')
    await verifyBothThemes(theme => {
      assertRows('.cards > article', '.cards > article > footer', theme + ' agent market')
      assertRequiredTextVisible('.cards > article .meta', theme + ' agent market')
    })

    textButton('我的智能体').click()
    await nextTick()
    const personal = [...document.querySelectorAll('.cards > article.personal')]
    check(personal.length === 3, 'personal agent cards did not render')
    const details = personal[1].querySelector('details')
    check(details, 'personal agent fixture needs a collapsed resource group')
    details.querySelector('summary').click()
    await nextTick()
    check(details.open, 'resource group did not expand')
    await verifyBothThemes(theme => {
      assertRows('.cards > article.personal', '.cards > article.personal > footer', theme + ' personal agents')
      assertRequiredTextVisible('.cards > article.personal .meta', theme + ' personal agents')
    })
  }

  async function verifyConnectors() {
    state.features = { ...state.features, mcp: true }
    state.sidebarCollapsed = false
    api.getMcpCatalog = async () => ({
      servers: [
        { id: 'short', name: '短连接器', code: 'short', description: '简短说明。', visibility: 'public' },
        {
          id: 'long', name: '名称会换行的连接器', code: 'long-code', visibility: 'private',
          description: '这段说明会占满两行并且与第一张卡片的内容高度不同。',
        },
      ],
    })
    await show(ConnectorsPage)
    await waitFor(() => document.querySelectorAll('.card-grid > .connector-card').length === 2, 'connector catalog did not load')
    await verifyBothThemes(theme => {
      assertRows('.card-grid > .connector-card', '.card-grid > .connector-card > .card-foot', theme + ' connector catalog')
      assertRequiredTextVisible('.card-grid > .connector-card > .card-foot', theme + ' connector catalog')
    })

    await show(ConnectorsPage, { standalonePreview: true })
    check(document.querySelectorAll('.card-grid > .connector-card').length >= 2, 'connector market preview did not render')
    await verifyBothThemes(theme => {
      assertRows('.card-grid > .connector-card', '.card-grid > .connector-card > .card-foot', theme + ' connector market')
      assertRequiredTextVisible('.card-grid > .connector-card > .card-foot', theme + ' connector market')
    })
  }

  async function verifyArtifacts() {
    const longTitle = '这是一个足够长的会话标题，用来确认作品来源在任何卡片宽度下都不会被省略号隐藏'
    state.booted = true
    state.sidebarCollapsed = false
    state.libraryLoading = false
    state.librarySearch = ''
    state.libraryKind = ''
    state.sessions = [{ sessionKey: 'long-session', title: longTitle }]
    state.libraryArtifacts = [
      {
        id: 'plain', kind: 'web', title: '未分享的作品', version: 1, updatedAt: '2026-12-26T00:00:00Z',
        versions: [{ n: 1, files: [{ path: 'index.html' }] }],
      },
      {
        id: 'shared', kind: 'doc', title: '已发布到市场的作品', version: 3, updatedAt: '2026-12-26T00:00:00Z',
        sessionKey: 'long-session', share: { market: true },
        versions: [{ n: 3, files: [{ path: 'a.md' }, { path: 'b.md' }, { path: 'c.md' }, { path: 'd.md' }] }],
      },
      {
        id: 'link', kind: 'image', title: '只有链接分享的作品', version: 2, updatedAt: '2026-12-26T00:00:00Z',
        sessionKey: 'long-session', share: { market: false },
        versions: [{ n: 2, files: [{ path: 'one.png' }, { path: 'two.png' }] }],
      },
    ]
    await show(ArtifactsPage)
    check(document.querySelectorAll('.grid > .card').length === 3, 'artifact library cards did not render')
    await verifyBothThemes(theme => {
      assertRows('.grid > .card', '.grid > .card > .card-footer', theme + ' artifact library')
      assertRequiredTextVisible('.grid > .card .card-meta, .grid > .card .card-share', theme + ' artifact library')
    })
  }

  async function verifyMarket() {
    state.booted = true
    state.marketLoading = false
    state.marketSearch = ''
    state.marketKind = ''
    state.marketNote = ''
    state.marketItems = [
      {
        token: 'plain', kind: 'web', title: '没有简介的作品', author: '作者', fileCount: 2, views: 8,
        updatedAt: '2026-12-26T00:00:00Z',
      },
      {
        token: 'summary', kind: 'doc', title: '带两行简介的作品', summary: '这段摘要占满两行，用来制造同一行卡片正文高度的差异。',
        author: '另一位作者', fileCount: 6, views: 21, updatedAt: '2026-12-26T00:00:00Z',
      },
      {
        token: 'third', kind: 'image', title: '第三份作品', author: '作者三', fileCount: 1, views: 1,
        updatedAt: '2026-12-26T00:00:00Z',
      },
    ]
    await show(MarketPage)
    check(document.querySelectorAll('.grid > .card').length === 3, 'market cards did not render')
    await verifyBothThemes(theme => {
      assertRows('.grid > .card', '.grid > .card > .card-meta', theme + ' artifact market')
      assertRequiredTextVisible('.grid > .card > .card-meta', theme + ' artifact market')
    })
  }

  async function verifySkills() {
    state.booted = true
    state.sidebarCollapsed = false
    state.skillsNote = ''
    state.skills = [
      { name: 'short-skill', displayName: '短技能', description: '一句话说明。', scope: 'platform' },
      {
        name: 'long-skill', displayName: '名称更长的另一个技能',
        description: '两行技能说明会占据更多正文高度。', scope: 'personal',
      },
      { name: 'third-skill', displayName: '第三技能', description: '', scope: 'platform' },
    ]
    await show(SkillsPage)
    check(document.querySelectorAll('.card-grid > .skill-card').length === 3, 'skill cards did not render')
    await verifyBothThemes(theme => {
      assertRows('.card-grid > .skill-card', '.card-grid > .skill-card > .card-foot', theme + ' skills')
      assertRequiredTextVisible('.card-grid > .skill-card > .card-foot', theme + ' skills')
    })
  }

  async function run() {
    check(innerWidth === expectedWidth, 'CDP viewport mismatch: expected ' + expectedWidth + ', got ' + innerWidth)
    await verifyAgents()
    await verifyConnectors()
    await verifyArtifacts()
    await verifyMarket()
    await verifySkills()
  }

  try {
    await run()
    document.body.dataset.result = 'passed'
  } catch (error) {
    document.body.dataset.error = error.stack || String(error)
  }
`

class CdpClient {
  constructor(url) {
    this.socket = new globalThis.WebSocket(url)
    this.pending = new Map()
    this.nextId = 0
  }

  async open() {
    await new Promise((resolveOpen, reject) => {
      this.socket.addEventListener('open', resolveOpen, { once: true })
      this.socket.addEventListener('error', reject, { once: true })
    })
    this.socket.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (!message.id) return
      const pending = this.pending.get(message.id)
      this.pending.delete(message.id)
      pending?.(message)
    })
    this.socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        pending({ error: { message: 'CDP socket closed before the command completed' } })
      }
      this.pending.clear()
    })
    return this
  }

  send(method, params = {}) {
    return new Promise((resolveSend, reject) => {
      const id = ++this.nextId
      this.pending.set(id, message => message.error
        ? reject(new Error(`${method}: ${message.error.message}`))
        : resolveSend(message.result))
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  close() {
    this.socket.close()
  }
}

async function pageTarget(port) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    try {
      const targets = await (await globalThis.fetch(`http://127.0.0.1:${port}/json/list`)).json()
      const page = targets.find(target => target.type === 'page')
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {
      // Chromium has not opened its debugging endpoint yet.
    }
    await delay(25)
  }
  throw new Error('Chromium debugging endpoint did not become ready')
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  })
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  }
  return result.result.value
}

async function checkWidth(cdp, url, width) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await cdp.send('Page.navigate', { url: `${url}?width=${width}` })
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    const state = await evaluate(cdp, `({
      width: innerWidth,
      result: document.body?.dataset?.result || '',
      error: document.body?.dataset?.error || '',
    })`)
    if (state.error) throw new Error(`${width}px fixture failed:\n${state.error}`)
    if (state.result === 'passed') {
      assert.equal(state.width, width, 'CDP must set the CSS viewport width')
      return
    }
    await delay(25)
  }
  throw new Error(`${width}px fixture timed out`)
}

const browser = await findBrowser()

test(
  'real card pages keep row geometry and required text across 390, 768 and 1440 viewports',
  { skip: browser ? false : 'No Chromium/Chrome executable is available' },
  async t => {
    const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
    const profile = await mkdtemp(join(tmpdir(), 'card-grid-chrome-'))
    const cacheDir = await mkdtemp(join(tmpdir(), 'card-grid-vite-'))
    const port = await freePort()
    const debugPort = await freePort()
    const server = await createServer({
      root: webDir,
      cacheDir,
      optimizeDeps: { noDiscovery: true },
      server: {
        host: '127.0.0.1',
        port,
        strictPort: true,
        hmr: false,
        ws: false,
      },
      plugins: [{
        name: 'card-grid-fixture',
        resolveId(id) {
          if (id === '/card-grid-test.js') return '\0card-grid-test.js'
        },
        load(id) {
          if (id === '\0card-grid-test.js') return fixture
        },
        configureServer(s) {
          s.middlewares.use('/card-grid-fixture', (_req, res) => {
            res.setHeader('Content-Type', 'text/html')
            res.end('<meta charset="utf-8"><div id="app"></div><script type="module" src="/card-grid-test.js"></script>')
          })
        },
      }],
    })

    let chrome
    let cdp
    let primaryError
    const cleanupErrors = []
    try {
      await server.listen()
      chrome = spawn(browser, [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-first-run',
        '--no-default-browser-check',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${profile}`,
        'about:blank',
      ], {
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: posix,
      })
      let stderr = ''
      chrome.stderr.on('data', chunk => { stderr += chunk })
      cdp = await new CdpClient(await pageTarget(debugPort)).open()
      await cdp.send('Runtime.enable')
      await cdp.send('Page.enable')
      const url = `http://127.0.0.1:${server.httpServer.address().port}/card-grid-fixture`
      for (const width of [390, 768, 1440]) {
        await t.test(`${width}px`, async () => {
          try {
            await checkWidth(cdp, url, width)
          } catch (error) {
            throw new Error(`${error.message}\nChromium stderr:\n${stderr.slice(-4000)}`, { cause: error })
          }
        })
      }
    } catch (error) {
      primaryError = error
    }
    if (cdp) {
      const closing = cdp.send('Browser.close').catch(() => {})
      await Promise.race([closing, delay(500)])
      cdp.close()
    }
    try {
      await stopBrowser(chrome)
    } catch (error) {
      cleanupErrors.push(`Chrome: ${error.message}`)
    }
    try {
      await closeServer(server)
    } catch (error) {
      cleanupErrors.push(`Vite: ${error.message}`)
    }
    for (const [name, directory] of [['Chrome profile', profile], ['Vite cache', cacheDir]]) {
      try {
        await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      } catch (error) {
        cleanupErrors.push(`${name} (${directory}): ${error.message}`)
      }
    }
    if (cleanupErrors.length) {
      const message = `card-grid browser fixture cleanup failed:\n${cleanupErrors.join('\n')}`
      if (primaryError) primaryError.message += `\n${message}`
      else throw new AggregateError(cleanupErrors, message)
    }
    if (primaryError) throw primaryError
  },
)
