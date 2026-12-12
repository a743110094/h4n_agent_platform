import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanServers } from '../src/mcp/validate.js'
import { loadConfig } from '../src/config.js'

const url = 'https://example.org/Mcp'
const options = { allowedUrls: [url] }
const clean = entry => cleanServers({ docs: { url, ...entry } }, options)

test('only literal header values and strictly typed fields survive', () => {
  assert.equal(clean({ headers: { Authorization: 'Bearer token' } }).docs.headers.Authorization, 'Bearer token')
  for (const value of ['!cmd', 'Bearer $KEY', '${KEY}', 'x\r\ny', null, 1, {}]) assert.throws(() => clean({ headers: { Authorization: value } }))
  for (const entry of [{ enabled: 'false' }, { timeout: '5' }, { description: [] }, { command: 'x' }, { env: {} }]) assert.throws(() => clean(entry))
})

test('reject prototype keys and non-records at every map boundary', () => {
  for (const key of ['__proto__', 'constructor', 'prototype', 'toString']) {
    assert.throws(() => cleanServers({ [key]: { url } }, options))
    assert.throws(() => clean({ headers: { [key]: 'literal' } }))
    assert.throws(() => clean({ toolExposure: { [key]: 'direct' } }))
  }
  assert.throws(() => cleanServers(undefined, options))
  assert.throws(() => cleanServers({ docs: Object.create({ url }) }, options))
})

test('endpoint allowlist is exact, case sensitive and empty by default', () => {
  assert.throws(() => cleanServers({ docs: { url } }))
  for (const other of [url + '/tools', url.toLowerCase(), url + '?a=1', url + '#x']) assert.throws(() => clean({ url: other }))
  const config = env => loadConfig({ cwd: '/nonexistent', env: { AUTH_MODE: 'dev', LLM_MODE: 'faux', SANDBOX_MODE: 'local', DATABASE_URL: 'postgres://localhost/test', ...env } }).mcp
  assert.equal(config({}).enabled, false)
  assert.deepEqual(config({}).allowedUrls, [])
  assert.deepEqual(config({ MCP_ALLOWED_URLS: `${url}, https://example.net` }).allowedUrls, [url, 'https://example.net/'])
  assert.throws(() => config({ MCP_ALLOWED_URLS: '*' }))
})
