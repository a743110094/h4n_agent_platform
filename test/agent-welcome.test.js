import assert from 'node:assert/strict'
import test from 'node:test'
import { readWelcomeDesign, validateWelcomeDesign } from '../shared/welcome-design.js'
import { createAgentStore, VersionConflictError } from '../src/agents/store.js'
import { createMemoryStorage } from './helpers/memory-storage.js'

const card = { icon: 'tasks', label: '我的待办', description: '查看数量', prompt: '查询我目前的待办数量' }
const design = { icon: 'sparkle', title: '业务助手', subtitle: '选择要查看的内容', cards: [card] }
const makeStore = () => createAgentStore({ storage: createMemoryStorage(), config: {} })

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
