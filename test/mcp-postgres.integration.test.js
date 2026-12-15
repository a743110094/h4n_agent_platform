import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

// MCP_PG_INTEGRATION=1 node --test test/mcp-postgres.integration.test.js
// Never accept a database URL: both psql and Prisma target this new container.
test('migrate legacy MCP catalog and exercise transactional store on postgres:16', { skip: process.env.MCP_PG_INTEGRATION !== '1' }, async t => {
  const name = `mcp-test-${randomUUID()}`
  const password = randomUUID()
  const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  docker(['run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:16'])
  t.after(() => docker(['rm', '-f', '-v', name]))
  const sql = (database, input) => docker(['exec', '-i', name, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database], input)
  for (let i = 0; ; i++) {
    try { docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); break } catch (err) { if (i >= 60) throw err; await delay(500) }
  }
  const migration = dir => readFileSync(new URL(`../prisma/migrations/${dir}/migration.sql`, import.meta.url), 'utf8')
  const migrate = migration('20261212140000_store_mcp_servers') + '\n' + migration('20261212150000_mcp_visibility') + '\n' + migration('20261213130000_connector_allowed_urls')
  const url = 'https://example.org/mcp'
  const docs = { id: randomUUID(), url, description: 'fixture', headers: { Authorization: 'fixture-token' }, timeout: 25, enabled: true, exposure: 'direct', toolExposure: { search: 'hidden' } }
  const other = { id: randomUUID(), url }
  const valid = { version: 17, mcpServers: { docs, other } }
  const setup = (db, doc) => {
    sql('postgres', `CREATE DATABASE ${db};`)
    for (const dir of ['20261212122147_init', '20261212134000_session_agent']) sql(db, migration(dir))
    const insert = (collection, owner, value) => sql(db, `INSERT INTO ap_kv(collection,owner,id,payload) VALUES ('${collection}','${owner}','config',$fixture$${JSON.stringify(value)}$fixture$);`)
    if (doc) insert('mcp_catalog', '', doc)
    for (const collection of ['mcp_servers', 'mcp_catalog']) insert(collection, 'alice', { version: 99, mcpServers: { personal: { id: randomUUID(), url, headers: { Authorization: 'personal-fixture' } } } })
  }
  for (const [db, doc, version] of [['absent', null, 0], ['empty', { version: 12, mcpServers: {} }, 12]]) await t.test(db, () => {
    setup(db, doc); sql(db, migrate)
    assert.equal(sql(db, 'SELECT version FROM mcp_catalog_revision'), String(version))
    assert.equal(sql(db, 'SELECT count(*) FROM mcp_servers'), '0')
  })
  await t.test('malformed migration rolls back DDL and preserves source', () => {
    const bad = { ...valid, mcpServers: { docs, broken: { ...other, enabled: 'false' } } }
    setup('bad', bad)
    assert.throws(() => sql('bad', migrate), /Malformed legacy MCP server/)
    assert.equal(sql('bad', "SELECT to_regclass('mcp_servers') IS NULL AND to_regclass('mcp_catalog_revision') IS NULL"), 't')
    assert.deepEqual(JSON.parse(sql('bad', "SELECT payload FROM ap_kv WHERE owner=''")), bad)
  })
  await t.test('normalized collisions and reserved codes preserve every UUID', () => {
    const id = randomUUID()
    const fallback = `mcp_${id.replaceAll('-', '')}`
    const entries = { 'Doc-S': { id, url }, doc_s: { id: randomUUID(), url }, [fallback]: { id: randomUUID(), url }, Prototype: { id: randomUUID(), url } }
    setup('collisions', { version: 11, mcpServers: entries }); sql('collisions', migrate)
    assert.equal(sql('collisions', 'SELECT count(DISTINCT code) FROM mcp_servers WHERE visibility=\'public\' AND owner_id IS NULL'), '4')
    for (const [name, entry] of Object.entries(entries)) assert.equal(sql('collisions', `SELECT id FROM mcp_servers WHERE name='${name}'`), entry.id)
    assert.equal(sql('collisions', "SELECT code FROM mcp_servers WHERE name='doc_s'"), 'doc_s')
    for (const code of ['BAD','bad-code','constructor','prototype','__proto__','a'.repeat(41)]) assert.throws(() => sql('collisions', `UPDATE mcp_servers SET code='${code}' WHERE name='Prototype'`), /code_check/)
    for (const owner of ['NULL', "''", "' '"]) assert.throws(() => sql('collisions', `UPDATE mcp_servers SET visibility='private', owner_id=${owner}`), /private_owner_check/)
  })
  setup('catalog', valid); sql('catalog', migrate)
  const port = docker(['port', name, '5432/tcp']).match(/^127\.0\.0\.1:(\d+)$/)[1]
  const { createPrismaClient } = await import('../src/persistence/prisma.js')
  const { createMcpStore, McpVersionConflictError } = await import('../src/mcp/store.js')
  const config = { database: { url: `postgresql://postgres:${password}@127.0.0.1:${port}/catalog` }, mcp: { enabled: true } }
  const client = createPrismaClient({ config, logger: {} })
  try {
    const store = createMcpStore({ config, storage: { client } })
    assert.deepEqual(await store.loadForRun({ username: 'alice', ids: [docs.id] }), {})
    await client.connectorAllowedUrl.create({ data: { url } })
    const username = 'alice'
    const masked = { ...docs, headers: { Authorization: '***' }, name: 'docs', visibility: 'public' }
    const shared = { ...other, name: 'other', visibility: 'public' }
    assert.deepEqual(await store.get(), { version: 17, mcpServers: { docs: { ...masked, owner_id: null }, other: { ...shared, owner_id: null } } })
    assert.equal((await store.loadForRun({ username, ids: [docs.id] })).docs.headers.Authorization, 'fixture-token')
    const claimed = { ...masked, name: 'other', visibility: 'private' }
    const swap = { username, version: 17, mcpServers: { docs: shared, other: { ...claimed, claimOwnership: true } } }
    const results = await Promise.allSettled([store.put(swap), store.put(swap)])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    const conflict = results.find(r => r.status === 'rejected').reason
    assert.ok(conflict instanceof McpVersionConflictError); assert.equal(conflict.currentVersion, 18)
    const before = await store.get()
    assert.deepEqual(before, { version: 18, mcpServers: { docs: { ...shared, owner_id: null }, other: { ...claimed, owner_id: username } } })
    assert.deepEqual((await store.listAvailable({ username: 'bob' })).map(s => s.code), ['docs'])
    assert.deepEqual(await store.loadForRun({ username: 'bob', ids: [docs.id] }), {})
    assert.equal((await store.loadForRun({ username, ids: [docs.id] })).other.headers.Authorization, 'fixture-token')
    // A deferred trigger fails at COMMIT, after the revision and row writes.
    sql('catalog', `CREATE SEQUENCE rollback_probe;
      CREATE FUNCTION reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('rollback_probe'); RAISE EXCEPTION 'forced rollback'; END $$;
      CREATE CONSTRAINT TRIGGER reject_fixture AFTER INSERT ON mcp_servers DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_fixture();`)
    await assert.rejects(store.put({ username, version: 18, mcpServers: { replacement: { name: 'replacement', visibility: 'private', url } } }))
    assert.equal(sql('catalog', 'SELECT is_called FROM rollback_probe'), 't', 'write reached the deferred database trigger')
    assert.deepEqual(await store.get(), before)
    assert.equal((await store.loadForRun({ username, ids: [docs.id] })).other.headers.Authorization, 'fixture-token')
    assert.deepEqual(JSON.parse(sql('catalog', "SELECT payload FROM ap_kv WHERE owner=''")), valid)
  } finally { await client.$disconnect() }
})
