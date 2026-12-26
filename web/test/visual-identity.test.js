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
  for (const geometry of [
    'x="9" y="9" width="25" height="25" rx="7"',
    'x="30" y="30" width="25" height="25" rx="7"',
    'x="34" y="14" width="12" height="12" rx="3"',
    'x="20" y="35" width="11" height="14" rx="3"',
  ]) {
    assert.match(component, new RegExp(geometry))
    assert.match(favicon, new RegExp(geometry))
  }
  assert.match(component, /opacity="\.64"/)
  assert.match(favicon, /opacity="\.64"/)
  assert.match(component, /var\(--brand-node, #f3b96a\)/)
  assert.match(favicon, /fill="#f3b96a"/)
  assert.match(favicon, /fill="#735dd1"/)
})

test('智能体头像保留方耳、双眼与微笑的 C 方案机器人特征', async () => {
  const avatar = await readFile(new URL('src/components/AgentAvatar.vue', root), 'utf8')
  assert.match(avatar, /x="8" y="27"/)
  assert.match(avatar, /x="49" y="27"/)
  assert.match(avatar, /cx="24" cy="33"/)
  assert.match(avatar, /cx="40" cy="33"/)
  assert.match(avatar, /M26 42c4 4 8 4 12 0/)
})

test('机器人线稿在浅色和深色主题的渐变蓝端均达到 3:1', async () => {
  const [avatar, tokens] = await Promise.all([
    readFile(new URL('src/components/AgentAvatar.vue', root), 'utf8'),
    readFile(new URL('src/assets/tokens.css', root), 'utf8'),
  ])
  assert.match(avatar, /color:\s*#fff/)
  assert.match(avatar, /linear-gradient\(145deg, var\(--brand-accent\), var\(--brand-accent-2\)\)/)

  const colors = [...tokens.matchAll(/--brand-accent-2:\s*(#[0-9a-f]{6})/gi)].map(match => match[1])
  assert.equal(colors.length, 2)
  for (const color of colors) assert.ok(contrastWithWhite(color) >= 3, `${color} 与白色对比度不足`)
})

function contrastWithWhite(color) {
  const [red, green, blue] = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  return 1.05 / (luminance + 0.05)
}
