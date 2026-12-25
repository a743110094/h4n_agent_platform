import test from 'node:test'
import assert from 'node:assert/strict'

import {
  assertAvatarUrl,
  assertFullName,
  assertNickname,
  assertPhone,
  createUserStore,
  toUserProfile,
  toUserSummary,
} from '../src/identity/user-store.js'

function memoryMap(initial = new Map()) {
  return {
    get: key => initial.get(key),
    putIfAbsent(key, value) {
      if (!initial.has(key)) initial.set(key, value)
      return initial.get(key)
    },
    update(key, change) {
      if (!initial.has(key)) return undefined
      const next = change(initial.get(key))
      initial.set(key, next)
      return next
    },
    merge(key, patch) {
      return this.update(key, current => ({ ...current, ...patch }))
    },
    delete: key => initial.delete(key),
    many: async keys => keys.map(key => initial.get(key)).filter(Boolean),
    page({ cursor = '', limit = 50 } = {}) {
      const entries = [...initial.entries()].sort(([left], [right]) => left.localeCompare(right))
      const start = cursor ? entries.findIndex(([key]) => key > cursor) : 0
      const offset = start < 0 ? entries.length : start
      const sliced = entries.slice(offset, offset + limit)
      return {
        items: sliced.map(([, value]) => value),
        hasMore: offset + limitedLength(sliced, limit) < entries.length,
        nextCursor: sliced.at(-1)?.[0] || '',
      }
    },
    count: async () => initial.size,
    countByField: async () => new Map(),
    countMatching: async () => 0,
  }
}

function limitedLength(items, limit) {
  return Math.min(items.length, limit)
}

function fixture({ audit = null, records = new Map() } = {}) {
  const maps = {
    accounts: memoryMap(records),
    'account-email-writes': memoryMap(),
    'oidc-subjects': memoryMap(),
  }
  return {
    records,
    users: createUserStore({
      storage: { globalMap: name => maps[name] || memoryMap() },
      config: {},
      audit,
      logger: { warn() {}, info() {} },
    }),
  }
}

test('资料读取投影保留完整字段，而公共身份摘要不泄露敏感资料', () => {
  const record = {
    username: 'alice',
    nickname: '小艾',
    fullName: '艾丽丝',
    email: 'alice@example.com',
    phone: '+8613800138000',
    avatarUrl: 'https://cdn.example.com/alice.png',
    oidcId: 'union-001',
  }
  const profile = toUserProfile(record)
  assert.equal(profile.nickname, '小艾')
  assert.equal(profile.fullName, '艾丽丝')
  assert.equal(profile.email, 'alice@example.com')
  assert.equal(profile.phone, '+8613800138000')
  assert.equal(profile.avatarUrl, 'https://cdn.example.com/alice.png')

  assert.deepEqual(toUserSummary(record), {
    id: 'alice',
    displayName: '小艾',
    avatarUrl: 'https://cdn.example.com/alice.png',
  })
})

test('历史账号缺少资料字段时仍以空值读取，展示身份不退回登录 ID', () => {
  const profile = toUserProfile({ username: 'union-001', email: 'legacy@example.com' })
  assert.equal(profile.fullName, '')
  assert.equal(profile.phone, '')
  assert.equal(profile.avatarUrl, '')
  assert.deepEqual(toUserSummary(profile), {
    id: 'union-001',
    displayName: '未命名用户',
    avatarUrl: '',
  })
})

test('资料校验归一化合法输入，并拒绝危险或超长内容', () => {
  assert.equal(assertNickname('  小艾\u0000  '), '小艾')
  assert.equal(assertFullName('  艾丽丝\t '), '艾丽丝')
  assert.equal(assertPhone('+86 138-0013-8000'), '+8613800138000')
  assert.equal(assertAvatarUrl(' https://cdn.example.com/a.png '), 'https://cdn.example.com/a.png')
  assert.equal(assertAvatarUrl('/avatars/a.png'), '/avatars/a.png')

  assert.throws(() => assertNickname('名'.repeat(65)), /64/)
  assert.throws(() => assertFullName('名'.repeat(101)), /100/)
  assert.throws(() => assertPhone('013800138000'), /手机号/)
  assert.throws(() => assertAvatarUrl('javascript:alert(1)'), /头像/)
  assert.throws(() => assertAvatarUrl('//evil.example/a.png'), /头像/)
  assert.throws(() => assertAvatarUrl('http://cdn.example.com/a.png'), /头像/)
})

test('创建账号保存完整资料，旧密码资料缺失时保持空值', async () => {
  const { users, records } = fixture()
  const created = await users.create({
    username: 'alice',
    password: 'password123',
    nickname: '小艾',
    fullName: '艾丽丝',
    email: 'alice@example.com',
    phone: '+86 138-0013-8000',
    avatarUrl: '/avatars/alice.png',
  })
  assert.equal(created.fullName, '艾丽丝')
  assert.equal(created.phone, '+8613800138000')
  assert.equal(created.avatarUrl, '/avatars/alice.png')
  assert.equal(records.get('alice').displayName, undefined)

  const legacy = await users.create({ username: 'legacy', password: 'password123' })
  assert.equal(legacy.fullName, '')
  assert.equal(legacy.phone, '')
  assert.equal(legacy.avatarUrl, '')
})

test('本人更新只改非登录资料，两个并发补丁不会丢字段', async () => {
  const { users, records } = fixture()
  await users.create({
    username: 'alice',
    password: 'password123',
    email: 'alice@example.com',
    nickname: '旧昵称',
  })

  await Promise.all([
    users.updateProfile({
      username: 'alice',
      patch: { nickname: '新昵称', fullName: '艾丽丝' },
    }),
    users.updateProfile({
      username: 'alice',
      patch: { phone: '+8613800138000', avatarUrl: '/avatars/alice.png' },
    }),
  ])

  assert.equal(records.get('alice').nickname, '新昵称')
  assert.equal(records.get('alice').fullName, '艾丽丝')
  assert.equal(records.get('alice').phone, '+8613800138000')
  assert.equal(records.get('alice').avatarUrl, '/avatars/alice.png')
  assert.equal(records.get('alice').email, 'alice@example.com')

  await assert.rejects(
    users.updateProfile({ username: 'alice', patch: { email: 'new@example.com' } }),
    /邮箱/,
  )
  assert.equal(records.get('alice').email, 'alice@example.com')
})

test('管理员改邮箱要求全局唯一，并同步可信邮箱而不写完整资料到审计', async () => {
  const auditCalls = []
  const audit = {
    async record(value) {
      auditCalls.push(value)
      return true
    },
  }
  const { users, records } = fixture({ audit })
  await users.create({ username: 'alice', password: 'password123', email: 'alice@example.com' })
  await users.create({ username: 'bob', password: 'password123', email: 'bob@example.com' })

  const updated = await users.updateProfile({
    username: 'alice',
    patch: {
      email: 'alice.new@example.com',
      phone: '+8613900139000',
      fullName: '艾丽丝',
    },
    allowEmail: true,
    trustEmail: true,
    actor: { id: 'admin', name: '管理员' },
  })

  assert.equal(updated.email, 'alice.new@example.com')
  assert.equal(records.get('alice').trustedEmail, 'alice.new@example.com')
  assert.equal(records.get('alice').phone, '+8613900139000')
  assert.equal(auditCalls.length, 1)
  assert.deepEqual(auditCalls[0].after, {
    changedFields: ['email', 'fullName', 'phone'],
  })
  const recorded = JSON.stringify(auditCalls[0])
  assert.equal(recorded.includes('alice.new@example.com'), false)
  assert.equal(recorded.includes('+8613900139000'), false)

  await assert.rejects(
    users.updateProfile({
      username: 'alice',
      patch: { email: 'bob@example.com' },
      allowEmail: true,
      trustEmail: true,
      actor: { id: 'admin', name: '管理员' },
    }),
    /已经注册/,
  )
  assert.equal(records.get('alice').email, 'alice.new@example.com')
})
