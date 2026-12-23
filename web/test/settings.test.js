import { test } from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../src/lib/api.js'
import { parsePath, pathFor } from '../src/lib/route.js'

test('平台名缺失、空白或未注入时，开发页标题与界面统一回落', async t => {
  t.after(() => { delete globalThis.document })
  for (const content of [null, '  ', '__PLATFORM_NAME__', '自定义平台']) {
    globalThis.document = { title: '__PLATFORM_NAME__', querySelector: () => content === null ? null : { content } }
    const { platformName } = await import(`../src/lib/platform.js?case=${encodeURIComponent(content)}`)
    assert.equal(platformName, content === '自定义平台' ? content : 'AgentPod')
    assert.equal(globalThis.document.title, platformName)
  }
})

test('settings route, failed save, and retry preserve the authoritative list', async t => {
  globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({}) }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
  t.after(() => { delete globalThis.document; delete globalThis.localStorage })
  const { state } = await import('../src/stores/state.js')
  const { refreshSettings, saveSetting } = await import('../src/stores/admin.js')
  const route = parsePath('/admin/settings')
  assert.deepEqual(route, { name: 'admin', tab: 'settings' })
  assert.equal(pathFor({ view: route.name, adminTab: route.tab }), '/admin/settings')
  const item = { code: 'auth.oidc.enabled', module: 'auth', type: 'bool', value: 'false' }
  t.mock.method(api, 'adminListSettings', async () => ({ items: [item] }))
  const save = t.mock.method(api, 'adminSetSetting', async () => { throw new Error('denied') })
  await refreshSettings()
  assert.equal(await saveSetting(item.code, true), false)
  assert.equal(state.adminSettings[0].value, 'false')
  assert.match(state.adminSettingsNote, /denied/)
  assert.equal(state.adminSettingsBusy, false)
  save.mock.mockImplementation(async () => ({ items: [{ ...item, value: 'true' }] }))
  assert.equal(await saveSetting(item.code, true), true)
  assert.equal(state.adminSettings[0].value, 'true')
  assert.equal(state.adminSettingsNoteWarn, false)
})
