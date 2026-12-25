import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, URL } from 'node:url'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('历史表单：预留和执行异常只读展示，不能误报提交或取消成功', async t => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {} } })
  globalThis.document = { documentElement: { dataset: {} } }
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { default: Card } = await server.ssrLoadModule('/src/modules/genui/GenUICard.vue')
  const payload = {
    schemaVersion: 1, interactionId: 'g', kind: 'clarification', title: '确认',
    fields: [{ name: 'topic', label: '主题', type: 'string', required: true }], spec: { root: 'form', elements: {} },
  }
  for (const status of ['submitted', 'cancelled']) {
    for (const flag of ['unconfirmed', 'executed']) {
      const block = { ...payload, status, [flag]: true }
      const html = await renderToString(createSSRApp(Card, { block }))
      assert.match(html, flag === 'executed' ? /工具已执行.*检查执行结果/s : /未确认.*刷新会话/s)
      assert.doesNotMatch(html, /已提交|已取消|未提交任何内容|<button|<input/)
    }
    const html = await renderToString(createSSRApp(Card, { block: { ...payload, status } }))
    assert.match(html, status === 'submitted' ? /已提交/ : /已取消/)
  }
})
