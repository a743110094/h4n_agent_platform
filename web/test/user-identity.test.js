import test from 'node:test'
import assert from 'node:assert/strict'

import { userIdentityView } from '../src/lib/user-identity.js'

test('用户身份组件使用服务端展示名和头像摘要', () => {
  assert.deepEqual(userIdentityView({
    id: 'union-001',
    username: 'union-001',
    displayName: '小艾',
    avatarUrl: 'https://cdn.example/alice.png',
    email: 'alice@example.com',
  }), {
    displayName: '小艾',
    id: 'union-001',
    avatarUrl: 'https://cdn.example/alice.png',
    initial: '小',
  })
})

test('缺少展示名时不会把账号、邮箱或外部 ID 猜成姓名', () => {
  const view = userIdentityView({
    username: 'union-001',
    email: 'alice@example.com',
    oidcId: 'external-id',
  })
  assert.equal(view.displayName, '未命名用户')
  assert.equal(view.initial, '未')
  assert.equal(view.id, 'union-001')
})
