import test from 'node:test'
import assert from 'node:assert/strict'

import { createUserDirectory } from '../src/identity/user-directory.js'

test('用户目录按当前资料批量生成公开身份摘要，不携带敏感字段', async () => {
  const calls = []
  const users = {
    async getMany(ids) {
      calls.push(ids)
      return [
        {
          username: 'alice',
          nickname: '小艾',
          fullName: '艾丽丝',
          avatarUrl: 'https://cdn.example/alice.png',
          email: 'alice@example.com',
          phone: '+8613800138000',
          oidcId: 'union-alice',
        },
        { username: 'bob', nickname: '', fullName: '鲍勃', avatarUrl: '' },
      ]
    },
  }
  const directory = createUserDirectory({ users })
  const found = await directory.resolve(['alice', 'bob', 'alice', 'gone'])

  assert.deepEqual(calls, [['alice', 'bob', 'gone']])
  assert.deepEqual([...found.values()], [
    { id: 'alice', displayName: '小艾', avatarUrl: 'https://cdn.example/alice.png' },
    { id: 'bob', displayName: '鲍勃', avatarUrl: '' },
    { id: 'gone', displayName: '未知用户', avatarUrl: '' },
  ])
  assert.equal(JSON.stringify([...found.values()]).includes('alice@example.com'), false)
  assert.equal(JSON.stringify([...found.values()]).includes('+8613800138000'), false)
  assert.equal(JSON.stringify([...found.values()]).includes('union-alice'), false)
})

test('用户目录查询失败时只记录脱敏告警并返回安全缺失标签', async () => {
  const warnings = []
  const directory = createUserDirectory({
    users: { async getMany() { throw new Error('database unavailable') } },
    logger: { warn(message, fields) { warnings.push({ message, fields }) } },
  })
  const found = await directory.resolve(['alice', 'bob'])
  assert.equal(found.get('alice').displayName, '未知用户')
  assert.equal(found.get('bob').displayName, '未知用户')
  assert.equal(warnings.length, 1)
  assert.equal('alice' in warnings[0].fields, false)
})

test('同名用户仍按稳定 ID 区分，资料改名后下一次查询立即使用新姓名', async () => {
  let aliceName = '张三'
  const directory = createUserDirectory({
    users: {
      async getMany() {
        return [
          { username: 'alice', fullName: aliceName },
          { username: 'bob', fullName: '张三' },
        ]
      },
    },
  })
  const first = await directory.resolve(['alice', 'bob'])
  assert.equal(first.get('alice').displayName, '张三')
  assert.equal(first.get('bob').displayName, '张三')
  assert.notEqual(first.get('alice').id, first.get('bob').id)

  aliceName = '张三丰'
  assert.equal((await directory.resolveOne('alice')).displayName, '张三丰')
})
