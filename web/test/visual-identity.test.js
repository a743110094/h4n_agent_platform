import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { URL } from 'node:url'

const root = new URL('..', import.meta.url)

test('C 智拼品牌标与 favicon 使用同一版本标识', async () => {
  const [component, favicon] = await Promise.all([
    readFile(new URL('src/components/BrandMark.vue', root), 'utf8'),
    readFile(new URL('public/favicon.svg', root), 'utf8'),
  ])
  assert.match(component, /data-brand-version="puzzle-c-v1"/)
  assert.match(favicon, /data-brand-version="puzzle-c-v1"/)
})

test('智能体头像保留方耳、双眼与微笑的 C 方案机器人特征', async () => {
  const avatar = await readFile(new URL('src/components/AgentAvatar.vue', root), 'utf8')
  assert.match(avatar, /x="8" y="27"/)
  assert.match(avatar, /x="49" y="27"/)
  assert.match(avatar, /cx="24" cy="33"/)
  assert.match(avatar, /cx="40" cy="33"/)
  assert.match(avatar, /M26 42c4 4 8 4 12 0/)
})
