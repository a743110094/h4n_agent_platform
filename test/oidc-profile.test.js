import test from 'node:test'
import assert from 'node:assert/strict'

import { createUserStore } from '../src/identity/user-store.js'
import { SCHEMA } from '../src/settings/store.js'

function fixture() {
  const accounts = new Map(), subjects = new Map(), emails = new Map()
  const storage = { globalMap: name => {
    const map = name === 'accounts' ? accounts : name === 'oidc-subjects' ? subjects : emails
    return {
      delete: key => map.delete(key),
      get: key => map.get(key),
      page: () => ({ items: [...map.values()] }),
      putIfAbsent(key, value) {
        if (!map.has(key)) map.set(key, value)
        return map.get(key)
      },
      update(key, change) {
        if (map.has(key)) map.set(key, change(map.get(key)))
        return map.get(key)
      },
      merge(key, patch) {
        return this.update(key, current => ({ ...current, ...patch }))
      },
    }
  } }
  return {
    records: accounts,
    users: createUserStore({ storage, config: {}, logger: { warn() {}, info() {} } }),
  }
}

const base = {
  issuer: 'https://idp.example',
  sub: 'subject',
  usernameHint: 'alice',
  verifiedEmail: 'alice@example.com',
  auto: true,
}

test('OIDC 登录同步姓名、手机号和头像，缺失或非法值保留旧值且不阻断', async () => {
  const { records, users } = fixture()
  const first = await users.resolveOidc({
    ...base,
    nickname: ' 小艾 ',
    fullName: ' 艾丽丝 ',
    phone: '+86 138-0013-8000',
    avatarUrl: 'https://cdn.example/alice.png',
  })
  assert.equal(first.fullName, '艾丽丝')
  assert.equal(first.phone, '+8613800138000')
  assert.equal(first.avatarUrl, 'https://cdn.example/alice.png')

  const silent = await users.resolveOidc({ ...base, nickname: '', fullName: '', phone: '', avatarUrl: '' })
  assert.equal(silent.fullName, '艾丽丝')
  assert.equal(silent.phone, '+8613800138000')
  assert.equal(silent.avatarUrl, 'https://cdn.example/alice.png')

  const invalid = await users.resolveOidc({
    ...base,
    nickname: '新昵称',
    fullName: '名'.repeat(101),
    phone: 'not-a-phone',
    avatarUrl: 'javascript:alert(1)',
  })
  assert.equal(invalid.username, first.username)
  assert.equal(invalid.nickname, '新昵称')
  assert.equal(invalid.fullName, '艾丽丝')
  assert.equal(invalid.phone, '+8613800138000')
  assert.equal(invalid.avatarUrl, 'https://cdn.example/alice.png')
  assert.equal(records.get(first.username).email, 'alice@example.com')
  assert.equal(records.get(first.username).oidcBinding.sub, 'subject')
  assert.equal(records.get(first.username).role, 'user')
})

test('OIDC 资料 claim 配置默认取标准字段，空串可关闭', () => {
  const byCode = new Map(SCHEMA.map(item => [item.code, item]))
  assert.deepEqual(byCode.get('auth.oidc.scopes').default.split(/\s+/).sort(), [
    'email', 'openid', 'phone', 'profile',
  ])
  assert.equal(byCode.get('auth.oidc.full_name_claim').default, 'name')
  assert.equal(byCode.get('auth.oidc.phone_claim').default, 'phone_number')
  assert.equal(byCode.get('auth.oidc.avatar_claim').default, 'picture')
  for (const code of ['auth.oidc.full_name_claim', 'auth.oidc.phone_claim', 'auth.oidc.avatar_claim']) {
    assert.match(byCode.get(code).description, /留空.*不映射/)
  }
})
