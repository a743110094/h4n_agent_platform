import { completeMcpSignIn, createMcpAuthProvider, startMcpSignIn } from '@earendil-works/pi-mcp/oauth'
import { createSecretBox } from '../credentials/secret-box.js'
import { requireStorage } from '../persistence/storage.js'

const COLLECTION = 'mcp-oauth'
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/

function assertId(value, label) {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw new Error(`Invalid MCP OAuth ${label}`)
}

export function createMcpOAuthStore({ storage, config }) {
  requireStorage(storage, 'MCP OAuth')
  const pending = storage.globalMap(COLLECTION)
  const challenges = new Map()
  const box = createSecretBox({ passphrase: config?.llm?.configSecret || '' })
  const redirectUrl = config?.mcp?.oauthCallbackUrl
  const settings = () => ({ clientId: config?.mcp?.oauthClientId || '', clientName: config?.mcp?.oauthClientName })
  const maxBytes = 64 * 1024
  function forUser(username, server) {
    if (typeof username !== 'string' || !username.trim() || username !== username.trim()) throw new Error('Authenticated username required')
    assertId(server, 'server id')
    const map = storage.mapFor(COLLECTION, username)
    return {
      async load() {
        const record = await map.get(server)
        if (record?.server !== server || typeof record.sealed !== 'string') return undefined
        try { return JSON.parse(box.open(record.sealed)) } catch { throw new Error('MCP OAuth credentials cannot be decrypted') }
      },
      async save(state) {
        if (!state || typeof state.serverUrl !== 'string' || Buffer.byteLength(JSON.stringify(state)) > maxBytes) throw new Error('Invalid MCP OAuth state')
        await map.put(server, { server, sealed: box.seal(JSON.stringify(state)) })
      },
      // ponytail: single-process deployments only; add a database lock before sharing refresh tokens across replicas.
      withRefreshLock: fn => fn(),
    }
  }
  return {
    callbackUrl: redirectUrl,
    forUser,
    challenges,
    provider({ username, server, serverUrl, onChallenge }) {
      return createMcpAuthProvider({ serverUrl, store: forUser(username, server), settings, redirectUrl, onChallenge })
    },
    async begin({ username, server, serverUrl }) {
      const result = await startMcpSignIn({
        serverUrl,
        store: forUser(username, server),
        redirectUrl,
        challenge: challenges.get(`${username}:${server}`),
        settings: settings(),
      })
      if (result.kind === 'authorized') return result
      await pending.put(`oauth_${result.state}`, {
        sealed: box.seal(JSON.stringify({
          username, server, serverUrl, authorization: result, redirectUrl, expiresAt: Date.now() + 10 * 60_000,
        })),
      })
      return { kind: 'redirect', authorizationUrl: result.authorizationUrl }
    },
    async complete({ transaction, response }) {
      if (typeof transaction !== 'string' || transaction.length < 16 || transaction.length > 512) throw new Error('Invalid MCP OAuth transaction')
      const record = await pending.take(`oauth_${transaction}`)
      if (typeof record?.sealed !== 'string') throw new Error('MCP OAuth transaction expired')
      let saved
      try { saved = JSON.parse(box.open(record.sealed)) } catch { throw new Error('MCP OAuth transaction cannot be decrypted') }
      if (saved.expiresAt <= Date.now()) throw new Error('MCP OAuth transaction expired')
      await completeMcpSignIn({
        serverUrl: saved.serverUrl,
        store: forUser(saved.username, saved.server),
        redirectUrl: saved.redirectUrl,
        settings: settings(),
        authorization: saved.authorization,
        response,
      })
      challenges.delete(`${saved.username}:${saved.server}`)
    },
  }
}
