import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, URL } from 'node:url'

import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

import { APP_ICON_MAP, resolveAppIcon } from '../src/lib/icon-map.js'

test('PulsoIcon 适配层覆盖现有站内图标语义', () => {
  const names = [
    'alert', 'app-window', 'archive', 'arrow-down', 'arrow-up', 'book', 'brain', 'chart',
    'check', 'chevron-down', 'chevron-right', 'clock', 'copy', 'crosshair', 'database',
    'expand', 'eye', 'file', 'folder', 'globe', 'image', 'link', 'link-off', 'lock',
    'log-out', 'mail', 'more', 'moon', 'panel-close', 'panel-open', 'paperclip', 'pencil',
    'pin', 'play', 'plug', 'plus', 'puzzle', 'refresh', 'search', 'settings', 'shield', 'shrink',
    'sparkle', 'square-pen', 'stop', 'store', 'sun', 'tasks', 'terminal', 'trash', 'user',
    'users', 'x',
  ]

  assert.equal(Object.keys(APP_ICON_MAP).length, names.length)
  for (const name of names) {
    assert.ok(APP_ICON_MAP[name], `missing PulsoIcon mapping: ${name}`)
  }
})

test('未知和原型链名称使用安全的文件图标兜底', () => {
  assert.equal(Object.getPrototypeOf(APP_ICON_MAP), null)
  for (const name of ['missing-icon', 'constructor', '__proto__', 'toString', '']) {
    const resolved = resolveAppIcon(name)
    assert.equal(resolved.name, 'file')
    assert.equal(resolved.fallback, true)
  }
  assert.equal(resolveAppIcon('search').name, 'search')
  assert.equal(resolveAppIcon('search').fallback, false)
})

test('未知图标可渲染，菜单中的智能体入口使用机器人头像', async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())

  const [{ default: AppIcon }, { default: MenuIcon }] = await Promise.all([
    server.ssrLoadModule('/src/components/AppIcon.vue'),
    server.ssrLoadModule('/src/components/MenuIcon.vue'),
  ])
  for (const name of ['missing-icon', 'constructor', '__proto__']) {
    const html = await renderToString(createSSRApp(AppIcon, { name }))
    assert.match(html, /<svg/)
    assert.match(html, /aria-hidden="true"/)
  }

  const agentMenu = await renderToString(createSSRApp(MenuIcon, {
    itemId: 'agents', icon: 'sparkle', size: 15,
  }))
  assert.match(agentMenu, /class="agent-avatar/)
  const regularMenu = await renderToString(createSSRApp(MenuIcon, {
    itemId: 'skills', icon: 'puzzle', size: 15,
  }))
  assert.match(regularMenu, /<svg/)
  assert.doesNotMatch(regularMenu, /agent-avatar/)
})
