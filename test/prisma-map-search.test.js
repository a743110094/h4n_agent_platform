import test from 'node:test'
import assert from 'node:assert/strict'

import { createPrismaMap } from '../src/persistence/prisma-map.js'

test('PostgreSQL map 的资料搜索生成正确 OR 条件、游标、limit 与转义参数', async () => {
  const calls = []
  const client = {
    async $queryRawUnsafe(sql, ...params) {
      calls.push({ sql, params })
      if (sql.startsWith('SELECT COUNT')) return [{ n: 3 }]
      return [
        { id: 'u3', payload: { username: 'u3', nickname: 'Alfa' } },
        { id: 'u4', payload: { username: 'u4', fullName: 'Alpha' } },
        { id: 'u5', payload: { username: 'u5', nickname: 'Alpine' } },
      ]
    },
    kv: {},
  }
  const map = createPrismaMap({ client, collection: 'accounts', owner: '' })

  const found = await map.page({
    cursor: 'u2',
    limit: 2,
    contains: 'A%_',
    fields: ['nickname', 'fullName'],
  })
  assert.deepEqual(found, {
    items: [
      { username: 'u3', nickname: 'Alfa' },
      { username: 'u4', fullName: 'Alpha' },
    ],
    hasMore: true,
    nextCursor: 'u4',
  })
  assert.equal(calls.length, 1)
  assert.match(calls[0].sql, /id ILIKE \$3 ESCAPE '\\'/)
  assert.match(calls[0].sql, /payload->>'nickname'/)
  assert.match(calls[0].sql, /payload->>'fullName'/)
  assert.match(calls[0].sql, /id > \$4/)
  assert.match(calls[0].sql, /LIMIT \$5/)
  assert.deepEqual(calls[0].params, ['accounts', '', '%A\\%\\_%', 'u2', 3])

  assert.equal(await map.count({
    contains: 'A%_',
    fields: ['nickname', 'fullName'],
  }), 3)
  assert.deepEqual(calls[1].params, ['accounts', '', '%A\\%\\_%'])
})

test('PostgreSQL map 在执行搜索前拒绝非白名单字段名', async () => {
  let called = false
  const map = createPrismaMap({
    client: {
      async $queryRawUnsafe() {
        called = true
        return []
      },
      kv: {},
    },
    collection: 'accounts',
    owner: '',
  })
  await assert.rejects(
    map.page({ contains: 'a', fields: ['nickname); DROP TABLE ap_kv; --'] }),
    /字段名不合法/,
  )
  await assert.rejects(
    map.count({ contains: 'a', fields: ['fullName OR 1=1'] }),
    /字段名不合法/,
  )
  assert.equal(called, false)
})
