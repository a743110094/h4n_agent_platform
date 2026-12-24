import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeMapping, readMigration } from '../src/lib/migration.js'

test('reject oversized packages before reading and refuse invalid UTF-8 instead of substituting file contents', async () => {
  await assert.rejects(readMigration({ size: 16 * 1024 * 1024 + 1 }), /16 MiB/)
  await assert.rejects(readMigration(new globalThis.Blob(['{"resources":["', Uint8Array.of(255), '"]}'])), TypeError)
})

test('renaming keeps connector URL but reuse drops it and requires a fresh target', () => {
  const item = { name: 'sales', target: 'sales', action: 'create' }
  const url = 'https://example.org/mcp'
  const withUrl = changeMapping(item, undefined, 'url', url)
  const renamed = changeMapping(item, withUrl, 'target', 'local-sales')
  assert.deepEqual(renamed, { action: 'create', target: 'local-sales', url })
  assert.deepEqual(changeMapping(item, renamed, 'action', 'reuse'), { action: 'reuse', target: '' })
})

test('explicit reuse of a conflicting agent binds the preview ID, not the display name', () => {
  const item = { action: 'reuse', target: 'local-id', name: 'Sales' }
  const reuse = changeMapping(item, undefined, 'target', item.target)
  assert.deepEqual(reuse, { action: 'reuse', target: 'local-id' })
  assert.deepEqual(changeMapping(item, reuse, 'action', 'create'), { action: 'create', target: 'Sales' })
})
