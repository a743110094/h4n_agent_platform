import { test } from 'node:test'
import assert from 'node:assert/strict'

import { installPortalNavigation } from '../src/lib/portal-navigation.js'
import { chatWelcomeDesign } from '../src/lib/chat-welcome.js'
import { validateWelcomeDesign } from '../../shared/welcome-design.js'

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
  const state = { embed, targetAgentId, portalAgentId: null, agentId: targetAgentId, targetStatus: 'available' }
  const stop = installPortalNavigation(state, win)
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
  return { ready, click, messages, stop, listeners, state }
}

test('中台握手和目标助手都就绪后，空对话展示三个业务问题，卸载后清除', () => {
  for (const handshakeFirst of [true, false]) {
    const { state, ready, stop, messages } = fixture()
    const design = () => chatWelcomeDesign(state, {}, true)
    if (handshakeFirst) {
      state.targetStatus = null
      ready()
      assert.equal(design(), null)
      state.targetStatus = 'available'
    } else {
      assert.equal(design(), null)
      ready()
    }
    const { cards } = validateWelcomeDesign(design())
    assert.deepEqual(cards.map(card => card.label), ['我的待办', '我发起的单据', '打开业务模块'])
    assert.match(cards[0].prompt, /待处理的审批.*前 5 条/)
    assert.match(cards[1].prompt, /本月我发起的单据.*审批进度/)
    assert.match(cards[2].prompt, /异常销退.*内部实验室.*缺货工单处理.*权限.*链接/)
    assert.deepEqual(messages, [])
    stop()
    assert.equal(design(), null)
  }
})

test('中台默认欢迎内容不替代作者设计、起始问题、其他助手或历史会话', () => {
  const { state, ready } = fixture()
  ready()
  const welcomeDesign = { icon: 'book', title: '自定义', subtitle: '', cards: [] }
  assert.deepEqual(chatWelcomeDesign(state, { welcomeDesign }, true), welcomeDesign)
  assert.equal(chatWelcomeDesign(state, { starterPrompts: ['已发布的问题'] }, true), null)
  assert.equal(chatWelcomeDesign(state, null, false), null)
  for (const change of [{ embed: false }, { agentId: 'other' }, { targetStatus: 'offline' },
    { targetAgentId: 'other', agentId: 'other' }]) {
    assert.equal(chatWelcomeDesign({ ...state, ...change }, {}, true), null)
  }
})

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
  const { ready, click, messages, state } = fixture()
  for (const override of [{ source: {} }, { isTrusted: false }, { data: {} }, { data: null },
    { origin: 'null' }, { origin: 'http://portal.example' }]) {
    ready(override)
    assert.equal(chatWelcomeDesign(state, {}, true), null)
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
