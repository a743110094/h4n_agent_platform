import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { readWelcomeDesign, validateWelcomeDesign, welcomeIcons } from '../shared/welcome-design.js'
import { createAgentStore, VersionConflictError } from '../src/agents/store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const card = { icon: 'tasks', label: '我的待办', description: '查看数量', prompt: '查询我目前的待办数量' }
const design = { icon: 'sparkle', title: '业务助手', subtitle: '选择要查看的内容', cards: [card] }
const makeStore = () => createAgentStore({ storage: createMemoryStorage(), config: {} })

test('默认欢迎图标在编辑器中明确表述为智能体', () => {
  assert.equal(welcomeIcons.sparkle, '智能体')
})

function testPng(width = 96, raw = Buffer.alloc(96 * 385), extra = '') {
  const chunk = (name, data) => {
    const bytes = Buffer.alloc(data.length + 12)
    bytes.writeUInt32BE(data.length)
    bytes.write(name, 4)
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.from('00000060000000600806000000', 'hex')
  header.writeUInt32BE(width)
  return 'data:image/png;base64,' + Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    ...(extra ? [chunk(extra, Buffer.from('private'))] : []),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

test('avatar upload rejects invalid thumbnails before saving or changing the version', async () => {
  const agents = makeStore()
  const ref = { username: 'owner', agentId: (await agents.create({ username: 'owner', name: 'A', welcomeDesign: design })).id }
  const invalid = ['https://example.org/i.png', 'data:image/svg+xml;base64,PHN2Zy8+',
    testPng(97), testPng().slice(0, -4), testPng() + 'AAAA', testPng(96, Buffer.alloc(120000)),
    testPng(96, Buffer.alloc(385 * 96, 5)), testPng(96, undefined, 'tEXt'), testPng() + 'A'.repeat(65536)]
  for (const avatar of [false, {}, { type: 'initial', data: 'no' }, { type: 'image', url: 'no' },
    ...invalid.map(data => ({ type: 'image', data }))]) {
    await assert.rejects(agents.update({ ...ref, expectedVersion: 1, welcomeDesign: { ...design, avatar } }), /头像|配置/)
  }
  assert.deepEqual((await agents.get(ref)).content.welcomeDesign, design)
  const avatar = { type: 'image', data: testPng() }
  await agents.update({ ...ref, expectedVersion: 1, welcomeDesign: { ...design, avatar } })
  await agents.publish({ ...ref, version: 2 })
  const initial = { ...design, avatar: { type: 'initial' } }
  await agents.update({ ...ref, expectedVersion: 2, welcomeDesign: initial })
  await assert.rejects(agents.update({ ...ref, expectedVersion: 2, welcomeDesign: design }), VersionConflictError)
  assert.deepEqual((await agents.listMarket())[0].welcomeDesign.avatar, avatar)
  await agents.publish({ ...ref, version: 3 })
  assert.deepEqual((await agents.listMarket())[0].welcomeDesign, initial)
  await agents.update({ ...ref, expectedVersion: 3, welcomeDesign: { ...design, avatar: null } })
  assert.deepEqual((await agents.get(ref)).content.welcomeDesign, design)
  assert.deepEqual((await agents.get({ ...ref, version: 2 })).content.welcomeDesign.avatar, avatar)
})

test('welcome design validates Unicode, card bounds and only explicit fields', () => {
  const max = { ...design, title: '💡'.repeat(200), cards: Array(5).fill(card) }
  assert.deepEqual(validateWelcomeDesign(max), max)
  assert.deepEqual(validateWelcomeDesign({ icon: 'file', title: ' 示例 ', cards: [] }),
    { icon: 'file', title: '示例', subtitle: '', cards: [] })
  for (const invalid of [false, 0, [], '', {}, { ...design, icon: '__proto__' }, { ...design, title: ' ' },
    { ...max, title: max.title + 'a' }, { ...max, subtitle: 'x'.repeat(241) },
    { ...max, cards: [...max.cards, card] }, { ...design, systemPrompt: 'private' },
    ...[null, { ...card, icon: 'bogus' }, { ...card, label: '' }, { ...card, prompt: ' ' },
      { ...card, description: 12 }, { ...card, prompt: 'x'.repeat(1001) },
      { ...card, description: 'x'.repeat(121) }, { ...card, label: 'x'.repeat(33) },
      { ...card, tools: ['secret'] }].map(item => ({ ...design, cards: [item] }))]) {
    assert.throws(() => validateWelcomeDesign(invalid))
    assert.equal(readWelcomeDesign(invalid), null)
  }
})

test('design is versioned, owner-only, retained on omission and cleared only with null', async () => {
  const agents = makeStore()
  const username = 'owner'
  const created = await agents.create({ username, name: 'A', welcomeDesign: design, starterPrompts: ['Legacy'] })
  assert.deepEqual(created.welcomeDesign, design)
  const ref = { username, agentId: created.id }
  assert.equal(await agents.get({ ...ref, username: 'other' }), null)
  await assert.rejects(agents.update({ ...ref, expectedVersion: 1, welcomeDesign: {} }))
  const changed = await agents.update({ ...ref, expectedVersion: 1, name: 'B' })
  assert.deepEqual(changed.content.welcomeDesign, design)
  await assert.rejects(agents.update({ ...ref, expectedVersion: 1, welcomeDesign: null }), VersionConflictError)
  const results = await Promise.allSettled(['one', 'two'].map(title =>
    agents.update({ ...ref, expectedVersion: 2, welcomeDesign: { ...design, title } })))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.ok(results.find(r => r.status === 'rejected').reason instanceof VersionConflictError)
  const disabled = await agents.update({ ...ref, expectedVersion: 3, welcomeDesign: null })
  assert.equal(disabled.content.welcomeDesign, null)
  assert.deepEqual(disabled.content.starterPrompts, ['Legacy'])
  assert.deepEqual((await agents.get({ ...ref, version: 2 })).content.welcomeDesign, design)
})
