import test from 'node:test'
import assert from 'node:assert/strict'
import { pickClaim } from '../src/identity/oidc.js'
import { createUserStore, toPublicUser } from '../src/identity/user-store.js'

test('id_claim 取值：类型检查、去控制字符、trim、截断 128、不做 ASCII 清洗', () => {
  assert.equal(pickClaim({ sub: ' 1234-uuid ' }, 'sub', 128), '1234-uuid')
  assert.equal(pickClaim({ email: 'a@b.cn' }, 'email', 128), 'a@b.cn')
  assert.equal(pickClaim({ employee_no: 'E\ty\t001' }, 'employee_no', 128), 'Ey001')
  assert.equal(pickClaim({ sub: 'x'.repeat(200) }, 'sub', 128).length, 128)
  // 不倒退：配成 email 但 token 里没有 email 就是空，不是悄悄拿 sub 顶上
  assert.equal(pickClaim({ sub: 'sub-value' }, 'email', 128), '')
  assert.equal(pickClaim({ sub: 42 }, 'sub', 128), '')
  assert.equal(pickClaim({ sub: 'v' }, '', 128), '')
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

const base = { issuer: 'https://idp.example', sub: 'subject-1', usernameHint: 'alice', auto: true }

test('OIDC 登录把外部 ID 写进独立的 oidcId 字段，缺失时保留旧值', async () => {
  const { records, users } = fixture()
  const first = await users.resolveOidc({ ...base, oidcId: 'sub-uuid-1' })
  assert.equal(first.oidcId, 'sub-uuid-1')
  assert.equal(records.get(first.username).oidcId, 'sub-uuid-1')

  // 换成把 id_claim 指向工号：下次登录刷新
  const changed = await users.resolveOidc({ ...base, oidcId: 'E001' })
  assert.equal(changed.username, first.username)
  assert.equal(records.get(first.username).oidcId, 'E001')

  // claim 缺失不覆盖
  const silent = await users.resolveOidc({ ...base, oidcId: '' })
  assert.equal(silent.oidcId, 'E001')

  // 身份仍是 (issuer, sub)：外部 ID 相同的另一个 subject 是另一个账号
  const other = await users.resolveOidc({ ...base, sub: 'subject-2', usernameHint: 'bob', oidcId: 'E001' })
  assert.notEqual(other.username, first.username)
  assert.equal(other.oidcId, 'E001')
})

test('未配置 id_claim 时 oidcId 为空串，密码账号与老记录同理', async () => {
  const { records, users } = fixture()
  const viaOidc = await users.resolveOidc({ ...base })
  assert.equal(viaOidc.oidcId, '')
  const local = await users.create({ username: 'carol', password: 'password123' })
  assert.equal(local.oidcId, '')
  assert.equal(records.get('carol').oidcId, '')
  assert.equal(toPublicUser({ username: 'legacy' }).oidcId, '')
})
