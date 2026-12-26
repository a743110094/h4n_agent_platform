import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createAgentSession, DefaultResourceLoader, SessionManager } from '@earendil-works/pi-coding-agent'
import { buildMcpExtensions, excludedHostTools, toMcpEntries, isMcpOnlyAgent, waitForMcpTools, fetchMcpResponse, fetchWithConnectorToken } from '../src/agent/mcp.js'

const url = 'https://docs.example.com/mcp'
test('no connection on missing allowlist, endpoint mismatch, routing headers or config expressions', () => {
  for (const [entry, allowed] of [[{ url }, undefined], [{ url: url + '/other' }, [url]], ...[
    { headers: { Host: 'other.example' } }, { headers: { Authorization: '${TOKEN}' } },
    { headers: { Authorization: '!command' } }, { oauth: {} }, { command: 'unused' },
  ].map(extra => [{ url, ...extra }, [url]])]) {
    assert.deepEqual(toMcpEntries({ docs: entry }, allowed), [])
  }
})

test('failed HTTP response correlates the run with a valid request ID only', async t => {
  const uuid = '12345678-1234-4123-8123-123456789abc'
  const logged = []
  const logger = { warn: (...args) => logged.push(args) }
  let header = uuid
  t.mock.method(globalThis, 'fetch', async () => new Response('private body', {
    status: 503, headers: { 'X-Request-Id': header },
  }))
  const request = () => fetchMcpResponse(url, { headers: { authorization: 'secret' } }, logger, 'run1')
  assert.equal(await (await request()).text(), 'private body')
  header = 'other value'
  await request()
  assert.deepEqual(logged, [['MCP request failed', { runId: 'run1', status: 503, mcpRequestId: uuid }]])
})

test('connector token injection: bearer, static credentials, 401 retry, exchange failure fallback', async t => {
  const seen = []
  let statuses = []
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    seen.push({ url: String(target), redirect: init.redirect, auth: new Headers(init.headers || {}).get('authorization'), key: new Headers(init.headers || {}).get('x-api-key') })
    return new Response('ok', { status: statuses.shift() ?? 200 })
  })
  const logger = { warn() {} }
  const broker = () => ({
    n: 0, invalidated: 0, enabled: () => true,
    async accessToken() { return `token-${++this.n}` },
    invalidate() { this.invalidated++ },
  })

  // 没有静态凭据：注入交换令牌
  const first = broker()
  await fetchWithConnectorToken(url, { method: 'POST', body: '{}' }, { approved: {}, tokenBroker: first, username: 'alice', runId: 'r1', logger })
  assert.deepEqual(seen.at(-1), { url, redirect: 'error', auth: 'Bearer token-1', key: null })

  // 已有静态 Authorization / x-api-key：不交换、不覆盖
  await fetchWithConnectorToken(url, { method: 'POST', body: '{}', headers: { Authorization: 'STATIC' } }, { approved: { headers: { Authorization: 'STATIC' } }, tokenBroker: first, username: 'alice', runId: 'r1', logger })
  assert.equal(seen.at(-1).auth, 'STATIC')
  await fetchWithConnectorToken(url, { method: 'POST', body: '{}', headers: { 'x-api-key': 'KEY' } }, { approved: { headers: { 'x-api-key': 'KEY' } }, tokenBroker: first, username: 'alice', runId: 'r1', logger })
  assert.equal(seen.at(-1).key, 'KEY')
  assert.equal(first.n, 1)

  // 401：失效缓存、重换令牌并重试一次
  statuses = [401, 200]
  const retry = broker()
  const safeBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  const res = await fetchWithConnectorToken(url, { method: 'POST', body: safeBody }, { approved: {}, tokenBroker: retry, username: 'alice', runId: 'r1', logger })
  assert.equal(res.status, 200)
  assert.equal(retry.n, 2)
  assert.equal(retry.invalidated, 1)
  assert.equal(seen.at(-1).auth, 'Bearer token-2')

  // 交换失败：不注入、不抛错，回落到原有流程
  const failing = { enabled: () => true, async accessToken() { throw new Error('exchange denied') }, invalidate() {} }
  const fallback = await fetchWithConnectorToken(url, { method: 'POST', body: '{}' }, { approved: {}, tokenBroker: failing, username: 'alice', runId: 'r1', logger })
  assert.equal(fallback.status, 200)
  assert.equal(seen.at(-1).auth, null)

  // 连接器不在 opt-in allowlist：不注入
  const blocked = { enabled: () => true, allows: () => false, async accessToken() { throw new Error('should not run') }, invalidate() {} }
  await fetchWithConnectorToken(url, { method: 'POST', body: '{}' }, { approved: {}, tokenBroker: blocked, server: 'docs', username: 'alice', runId: 'r1', logger })
  assert.equal(seen.at(-1).auth, null)

  // tools/call 有副作用：401 不自动重试，保留原始 401 交给上层
  statuses = [401, 200]
  const toolRetry = broker()
  const toolBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} })
  const tool401 = await fetchWithConnectorToken(url, { method: 'POST', body: toolBody }, { approved: {}, tokenBroker: toolRetry, server: 'docs', username: 'alice', runId: 'r1', logger })
  assert.equal(tool401.status, 401)
  assert.equal(toolRetry.n, 1)
})

test('MCP-only policy covers the market alias and the source without affecting unrelated agents', () => {
  const config = { onlyAgentIds: ['market_a_abcdef012345'] }
  assert.ok(isMcpOnlyAgent(config, 'a_abcdef012345'))
  assert.ok(isMcpOnlyAgent(config, 'market_a_abcdef012345'))
  assert.equal(isMcpOnlyAgent(config, 'market_a_abcdef012346'), false)
  assert.equal(isMcpOnlyAgent(config, undefined), false)
})

test('MCP-only rejects missing, partial, or unready connectors before model execution', async () => {
  await assert.rejects(buildMcpExtensions({ mcpOnly: true, mcpServers: {} }), /暂不可用/)
  await assert.rejects(buildMcpExtensions({ mcpOnly: true, allowedUrls: [url], mcpServers: {
    docs: { url }, disabled: { url, enabled: false },
  } }), /暂不可用/)
  const session = { getAllTools: () => [], getActiveToolNames: () => [] }
  await assert.rejects(waitForMcpTools(session, { docs: {} }, 1), /尚未就绪/)
  session.getAllTools = () => [{ name: 'bash' }]
  await assert.rejects(waitForMcpTools(session, { docs: {} }, 0), /范围不匹配/)
})

for (const exposure of ['direct', 'deferred', 'codemode', 'codemode-deferred', 'restricted']) test(`isolated pi registry: ${exposure}`, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mcp-test-'))
  let closed = false
  const calls = []
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    calls.push([String(target), init.redirect, new Headers(init.headers).get('authorization')])
    if (init.method === 'DELETE') { closed = true; return new Response(null, { status: 204 }) }
    if (init.method === 'GET') return new Response(null, { status: 405 })
    const req = JSON.parse(init.body)
    if (!('id' in req)) return new Response(null, { status: 202 })
    const result = req.method === 'initialize' ? { protocolVersion: req.params.protocolVersion, serverInfo: { name: 'docs', version: '1' }, capabilities: { tools: {} } }
      : { tools: ['lookup', 'blocked'].map(name => ({ name, inputSchema: { type: 'object', properties: {} } })) }
    return Response.json({ jsonrpc: '2.0', id: req.id, result }, { headers: { 'mcp-session-id': 'test' } })
  })
  let session
  try {
    const headers = exposure === 'direct' ? undefined : { Authorization: 'PATH' }
    const mcpOnly = exposure === 'restricted'
    const mcpServers = { docs: { url, exposure: mcpOnly ? 'codemode' : exposure, headers, toolExposure: { blocked: 'hidden' } } }
    const extensionFactories = await buildMcpExtensions({ agentDir: dir, allowedUrls: [url], mcpServers, mcpOnly })
    const loader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, noExtensions: true, noSkills: true, extensionFactories })
    await loader.reload()
    ;({ session } = await createAgentSession({ cwd: dir, agentDir: dir, resourceLoader: loader, sessionManager: SessionManager.inMemory(dir), noTools: 'builtin', excludeTools: excludedHostTools([]) }))
    await session.bindExtensions({})
    const tool = 'mcp__docs__lookup'
    if (mcpOnly) {
      await waitForMcpTools(session, mcpServers, 2500)
      assert.deepEqual(session.getActiveToolNames(), [tool])
      assert.deepEqual(session.getCallableToolNames(), [tool])
      assert.deepEqual(session.getAllTools().map(item => item.name), [tool])
    }
    for (let n = 0; n < 100 && !session.getAllTools().some(t => t.name === tool); n++) await delay(20)
    assert.ok(session.getAllTools().some(t => t.name === tool))
    assert.ok(!session.getAllTools().some(t => t.sourceInfo.source === 'builtin'))
    assert.ok(session.getCallableToolNames().includes(tool))
    // Even explicit activation (the operation behind deferred discovery) cannot
    // resurrect an unregistered host tool or make it available to nested calls.
    const hostNames = excludedHostTools([])
    session.setActiveToolsByName([...session.getActiveToolNames(), ...hostNames])
    assert.ok(!session.getActiveToolNames().some(name => hostNames.includes(name)))
    assert.ok(!session.getCallableToolNames().some(name => hostNames.includes(name)))
    assert.equal(session.getActiveToolNames().includes(tool), mcpOnly || exposure === 'direct')
    if (!mcpOnly && exposure !== 'direct') assert.ok(session.getActiveToolNames().includes(exposure === 'deferred' ? 'tool_search' : 'codemode'))
  } finally {
    await session?.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    session?.dispose()
    await rm(dir, { recursive: true, force: true })
  }
  assert.ok(closed)
  assert.ok(calls.every(([target, redirect, header]) => target === url && redirect === 'error' && header === (exposure === 'direct' ? null : 'PATH')))
})

test('buildMcpExtensions connects with the exchanged connector token', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mcp-test-'))
  let session
  const auths = []
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    auths.push(new Headers(init.headers).get('authorization'))
    if (init.method === 'DELETE') return new Response(null, { status: 204 })
    if (init.method === 'GET') return new Response(null, { status: 405 })
    const req = JSON.parse(init.body)
    if (!('id' in req)) return new Response(null, { status: 202 })
    const result = req.method === 'initialize'
      ? { protocolVersion: req.params.protocolVersion, serverInfo: { name: 'docs', version: '1' }, capabilities: { tools: {} } }
      : { tools: [{ name: 'lookup', inputSchema: { type: 'object', properties: {} } }] }
    return Response.json({ jsonrpc: '2.0', id: req.id, result }, { headers: { 'mcp-session-id': 'test' } })
  })
  try {
    const tokenBroker = { enabled: () => true, accessToken: async () => 'exchanged-token', invalidate() {} }
    const extensionFactories = await buildMcpExtensions({
      agentDir: dir, allowedUrls: [url], mcpServers: { docs: { url, exposure: 'direct' } }, tokenBroker,
    })
    const loader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, noExtensions: true, noSkills: true, extensionFactories })
    await loader.reload()
    ;({ session } = await createAgentSession({
      cwd: dir, agentDir: dir, resourceLoader: loader, sessionManager: SessionManager.inMemory(dir),
      noTools: 'builtin', excludeTools: excludedHostTools([]),
    }))
    await session.bindExtensions({})
    for (let n = 0; n < 100 && !session.getAllTools().some(t => t.name === 'mcp__docs__lookup'); n++) await delay(20)
    assert.ok(session.getAllTools().some(t => t.name === 'mcp__docs__lookup'))
    assert.ok(auths.length > 0 && auths.every(auth => auth === 'Bearer exchanged-token'))
  } finally {
    await session?.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    session?.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

test('401 retry failure keeps the original 401 response body readable', async t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    return calls === 1 ? new Response('original-401', { status: 401 }) : new Response('upstream-500', { status: 500 })
  })
  const broker = { n: 0, enabled: () => true, async accessToken() { return `token-${++this.n}` }, invalidate() {} }
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  const res = await fetchWithConnectorToken(url, { method: 'POST', body }, { approved: {}, tokenBroker: broker, server: 'docs', username: 'alice', runId: 'r1', logger: { warn() {} } })
  assert.equal(res.status, 401)
  assert.equal(await res.text(), 'original-401')
})

test('401 retry network error keeps the original 401 response body readable', async t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    if (calls === 1) return new Response('original-401', { status: 401 })
    throw new Error('connect ECONNREFUSED')
  })
  const broker = { n: 0, enabled: () => true, async accessToken() { return `token-${++this.n}` }, invalidate() {} }
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  const res = await fetchWithConnectorToken(url, { method: 'POST', body }, { approved: {}, tokenBroker: broker, server: 'docs', username: 'alice', runId: 'r1', logger: { warn() {} } })
  assert.equal(res.status, 401)
  assert.equal(await res.text(), 'original-401')
})
