import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createAgentSession, DefaultResourceLoader, SessionManager } from '@earendil-works/pi-coding-agent'
import { buildMcpExtensions, excludedHostTools, toMcpEntries } from '../src/agent/mcp.js'

const url = 'https://docs.example.com/mcp'
test('no connection on missing allowlist, endpoint mismatch, routing headers or config expressions', () => {
  for (const [entry, allowed] of [[{ url }, undefined], [{ url: url + '/other' }, [url]], ...[
    { headers: { Host: 'other.example' } }, { headers: { Authorization: '${TOKEN}' } },
    { headers: { Authorization: '!command' } }, { oauth: {} }, { command: 'unused' },
  ].map(extra => [{ url, ...extra }, [url]])]) {
    assert.deepEqual(toMcpEntries({ docs: entry }, allowed), [])
  }
})

for (const exposure of ['direct', 'deferred', 'codemode', 'codemode-deferred']) test(`isolated pi registry: ${exposure}`, async t => {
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
      : { tools: [{ name: 'lookup', inputSchema: { type: 'object', properties: {} } }] }
    return Response.json({ jsonrpc: '2.0', id: req.id, result }, { headers: { 'mcp-session-id': 'test' } })
  })
  let session
  try {
    const headers = exposure === 'direct' ? undefined : { Authorization: 'PATH' }
    const extensionFactories = await buildMcpExtensions({ agentDir: dir, allowedUrls: [url], mcpServers: { docs: { url, exposure, headers } } })
    const loader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, noExtensions: true, noSkills: true, extensionFactories })
    await loader.reload()
    ;({ session } = await createAgentSession({ cwd: dir, agentDir: dir, resourceLoader: loader, sessionManager: SessionManager.inMemory(dir), noTools: 'builtin', excludeTools: excludedHostTools([]) }))
    await session.bindExtensions({})
    const tool = 'mcp__docs__lookup'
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
    assert.equal(session.getActiveToolNames().includes(tool), exposure === 'direct')
    if (exposure !== 'direct') assert.ok(session.getActiveToolNames().includes(exposure === 'deferred' ? 'tool_search' : 'codemode'))
  } finally {
    await session?.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    session?.dispose()
    await rm(dir, { recursive: true, force: true })
  }
  assert.ok(closed)
  assert.ok(calls.every(([target, redirect, header]) => target === url && redirect === 'error' && header === (exposure === 'direct' ? null : 'PATH')))
})
