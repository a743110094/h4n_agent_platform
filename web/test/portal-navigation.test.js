import { test } from 'node:test'
import assert from 'node:assert/strict'

import { installPortalNavigation } from '../src/lib/portal-navigation.js'

const origin = 'https://portal.example:8443'
const modulePath = '/os/workOrder/abnormalReturn'
const detail = modulePath + '?businessNumber=AR123'

function fixture({ embed = true, targetAgentId = 'chosen', standalone = false } = {}) {
  const messages = []
  const listeners = new Map()
  const events = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener(name, fn) {
      assert.equal(listeners.get(name), fn)
      listeners.delete(name)
    },
  }
  const parent = { postMessage: (...args) => messages.push(args) }
  const win = { ...events, parent, document: events }
  if (standalone) win.parent = win
  const stop = installPortalNavigation({ embed, targetAgentId }, win)
  function ready(overrides = {}) {
    listeners.get('message')?.({
      isTrusted: true, source: parent, origin, data: { type: 'emxee.portal.ready.v1' }, ...overrides,
    })
  }
  function click(href, overrides = {}) {
    let prevented = false
    const link = { getAttribute: key => key === 'href' ? href : null, hasAttribute: () => false }
    const target = { closest: selector => selector === '[data-assistant-reply] a[href]' ? link : null }
    listeners.get('click')?.({
      target, button: 0, isTrusted: true, preventDefault() { prevented = true }, ...overrides,
    })
    return prevented
  }
  return { ready, click, messages, stop, listeners }
}

test('内嵌助手收到直接父窗口的就绪消息后只发送相对路径，卸载后解绑', () => {
  const { ready, click, messages, stop, listeners } = fixture()
  assert.equal(click(origin + detail), false)
  ready()
  ready()
  assert.equal(messages.length, 0)
  for (const path of [modulePath, detail, '/os/workOrder/laboratoryInspection', '/os/workOrder/stockoutGoods']) {
    assert.equal(click(origin + path), true)
    assert.deepEqual(messages.splice(0), [[{ type: 'emxee.portal.navigate.v1', path }, origin]])
  }
  stop()
  assert.equal(listeners.size, 0)
  assert.equal(click(origin + detail), false)
})

test('独立页面、普通会话、无目标智能体和伪造握手均不接管链接', () => {
  for (const options of [{ standalone: true }, { embed: false }, { targetAgentId: '' }]) {
    assert.equal(fixture(options).listeners.size, 0)
  }
  const { ready, click, messages } = fixture()
  for (const override of [{ source: {} }, { isTrusted: false }, { data: {} }, { data: null },
    { origin: 'null' }, { origin: 'http://portal.example' }]) {
    ready(override)
    assert.equal(click((override.origin ?? origin) + detail), false)
  }
  assert.deepEqual(messages, [])
})

test('外链、路径改写、非单号参数或额外参数不交给父窗口', () => {
  const { ready, click, messages } = fixture()
  ready()
  for (const href of [
    detail, 'https://portal.example' + detail, 'https://portal.example.invalid' + detail,
    origin + '@outside.example' + modulePath, origin + '/other/..' + detail, origin + '/other',
    origin + modulePath + '?businessNumber=', origin + detail + '#other', origin + detail + '&next=1',
    origin + detail + '&businessNumber=AR456', origin + modulePath + '?businessNumber=TY123',
    origin + detail + '%2F', origin + detail + '1'.repeat(60), origin + '/os/workOrder/stockoutGoods?a=1',
  ]) assert.equal(click(href), false, href)
  assert.deepEqual(messages, [])
})

test('保留中键和修饰键等默认操作，不响应脚本点击及正文以外的内容', () => {
  const { ready, click, messages } = fixture()
  ready()
  for (const override of [
    { button: 1 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
    { defaultPrevented: true }, { isTrusted: false }, { target: { closest: () => null } },
    { target: { closest: () => ({ hasAttribute: () => true }) } },
  ]) assert.equal(click(origin + detail, override), false)
  assert.deepEqual(messages, [])
})
