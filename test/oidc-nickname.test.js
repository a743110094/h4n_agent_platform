import test from 'node:test'
import assert from 'node:assert/strict'
import { pickNickname } from '../src/identity/oidc.js'
import { createUserStore, toPublicUser } from '../src/identity/user-store.js'

test('nickname claim 取值：trim、去控制字符、保留中文、截断 64', () => {
  assert.equal(pickNickname({ nickname: '  张三\n' }, 'nickname'), '张三')
  assert.equal(pickNickname({ nickname: 'a\tb\u0000c' }, 'nickname'), 'abc')
  assert.equal(pickNickname({ nickname: '张'.repeat(100) }, 'nickname').length, 64)
  // 不倒退到别的 claim —— 配错了就是空，不是"猜一个"
  assert.equal(pickNickname({ name: 'Full Name' }, 'nickname'), '')
  assert.equal(pickNickname({ nickname: 123 }, 'nickname'), '')
  assert.equal(pickNickname({ nickname: 'x' }, ''), '')
})

function fixture() {
  const accounts = new Map(), subjects = new Map(), emails = new Map()
  const storage = { globalMap: name => {
    const m = name === 'accounts' ? accounts : name === 'oidc-subjects' ? subjects : emails
    return { delete: k => m.delete(k), get: k => m.get(k), page: () => ({ items: [...m.values()] }),
      putIfAbsent(k, v) { if (!m.has(k)) m.set(k, v); return m.get(k) },
      update(k, fn) { if (m.has(k)) m.set(k, fn(m.get(k))); return m.get(k) },
      merge(k, patch) { return this.update(k, r => ({ ...r, ...patch })) },
    }
  } }
  return { records: accounts, users: createUserStore({ storage, config: {} }) }
}

const base = { issuer: 'https://idp.example', sub: 'subject', usernameHint: 'alice', auto: true }

test('OIDC 登录把昵称写进独立的 nickname 字段，并随 IdP 改名刷新', async () => {
  const { records, users } = fixture()
  const first = await users.resolveOidc({ ...base, nickname: '张三' })
  assert.equal(first.nickname, '张三')
  assert.equal(records.get(first.username).nickname, '张三')
  // 昵称不参与唯一性：另一个人用同样的昵称照样能开通
  const other = await users.resolveOidc({ ...base, sub: 'subject-2', usernameHint: 'bob', nickname: '张三' })
  assert.notEqual(other.username, first.username)
  assert.equal(other.nickname, '张三')

  const renamed = await users.resolveOidc({ ...base, nickname: '张三丰' })
  assert.equal(renamed.username, first.username)
  assert.equal(records.get(first.username).nickname, '张三丰')

  // claim 缺失（空串）不覆盖已有昵称
  const silent = await users.resolveOidc({ ...base, nickname: '' })
  assert.equal(silent.nickname, '张三丰')
})

test('未配置 nickname_claim 时行为与今天一致，密码账号昵称为空串', async () => {
  const { records, users } = fixture()
  const viaOidc = await users.resolveOidc({ ...base })
  assert.equal(viaOidc.nickname, '')
  assert.equal('nickname' in records.get(viaOidc.username), true) // 字段存在但为空
  const local = await users.create({ username: 'carol', password: 'password123' })
  assert.equal(local.nickname, '')
  assert.equal(toPublicUser(records.get('carol')).nickname, '')
  // 老记录根本没有这个键 → 读作空串，不是 undefined
  assert.equal(toPublicUser({ username: 'legacy' }).nickname, '')
})
