import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { createServer as createTcpServer } from 'node:net'

export const delay = ms => new Promise(resolve => globalThis.setTimeout(resolve, ms))
export const posix = globalThis.process?.platform !== 'win32'

export const freePort = () => new Promise((resolve, reject) => {
  const socket = createTcpServer()
  socket.once('error', reject)
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address()
    socket.close(error => error ? reject(error) : resolve(port))
  })
})

function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null) return Promise.resolve(true)
  return new Promise(resolve => {
    let settled = false
    let timer
    const finish = value => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timer)
      resolve(value)
    }
    timer = globalThis.setTimeout(() => finish(false), timeoutMs)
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

export async function stopBrowser(child) {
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

export async function closeServer(server) {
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

export async function findBrowser() {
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

export class CdpClient {
  constructor(url) {
    this.socket = new globalThis.WebSocket(url)
    this.pending = new Map()
    this.nextId = 0
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true })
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
    return new Promise((resolve, reject) => {
      const id = ++this.nextId
      this.pending.set(id, message => message.error
        ? reject(new Error(`${method}: ${message.error.message}`))
        : resolve(message.result))
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  close() {
    this.socket.close()
  }
}

export async function pageTarget(port) {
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

export async function evaluate(cdp, expression, awaitPromise = false) {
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

export async function launchChrome(browser, { debugPort, profile }) {
  const child = spawn(browser, [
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
  child.stderr.on('data', chunk => { stderr += chunk })
  const cdp = await new CdpClient(await pageTarget(debugPort)).open()
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  return { child, cdp, stderr: () => stderr }
}

export async function closeChrome({ child, cdp }) {
  if (cdp) {
    const closing = cdp.send('Browser.close').catch(() => {})
    await Promise.race([closing, delay(500)])
    cdp.close()
  }
  await stopBrowser(child)
}

export async function setViewport(cdp, width, height = 900) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  })
}
