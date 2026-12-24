import { test } from 'node:test'
import assert from 'node:assert/strict'
import { URL } from 'node:url'

import { embedUrl } from '../src/lib/route.js'

test('内嵌地址带上 embed 与目标 ID，域名用访客真正看到的那个', () => {
  const url = new URL(embedUrl('market_a_0123456789ab', 'https://host.example'))
  assert.equal(url.origin, 'https://host.example')
  assert.equal(url.searchParams.get('embed'), '1')
  assert.equal(url.searchParams.get('history'), '1')
  assert.equal(url.searchParams.get('agentId'), 'market_a_0123456789ab')
})
