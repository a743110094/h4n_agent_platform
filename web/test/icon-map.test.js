import test from 'node:test'
import assert from 'node:assert/strict'

import { APP_ICON_MAP } from '../src/lib/icon-map.js'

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
