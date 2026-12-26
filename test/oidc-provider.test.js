import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { buildAuthUrl, handleCallback, clearDiscoveryCache, errorLogFields, safeReturnTo } from '../src/identity/oidc.js'

const issuer = 'https://provider.invalid'
const clientId = 'test-client'
const redirectUri = 'https://public.invalid/login/callback'
const config = { issuer, clientId, redirectUri }
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')

test('OIDC authorization and callback with a controlled provider', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...key.publicKey.export({ format: 'jwk' }), kid: 'provider', alg: 'RS256' }
  let nonce, corruptSignature, invalidProfile, tokenRequests = []
  // Stub only HTTP transport; discovery, grant processing and JWKS verification are real.
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    switch (String(url)) {
      case `${issuer}/.well-known/openid-configuration`:
        return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` })
      case `${issuer}/keys`:
        return Response.json({ keys: [jwk] })
      case `${issuer}/token`: {
        tokenRequests.push(new URLSearchParams(init.body))
        const now = Math.floor(Date.now() / 1000)
        const claims = { iss: issuer, aud: clientId, iat: now, exp: now + 300, nonce,
          sub: 'subject', email: 'test@example.invalid', preferred_username: 'tester',
          nickname: '测试员', name: invalidProfile ? 42 : '测试姓名',
          phone_number: invalidProfile ? 'not-a-phone' : '+86 138-0013-8000',
          picture: invalidProfile ? 'http://insecure.invalid/avatar.png' : 'https://cdn.invalid/avatar.png',
          employee_no: 'E001' }
        const payload = `${encode({ alg: 'RS256', kid: jwk.kid })}.${encode(claims)}`
        const signature = sign('RSA-SHA256', Buffer.from(payload), key.privateKey)
        if (corruptSignature) signature[0] ^= 1
        return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 300, token_type: 'Bearer',
          id_token: `${payload}.${signature.toString('base64url')}` })
      }
      default: throw new Error(`unexpected provider request: ${url}`)
    }
  })

  for (const scenario of ['success', 'invalid-profile', 'state', 'nonce', 'signature']) {
    await t.test(scenario, async () => {
      tokenRequests = []
      const auth = await buildAuthUrl(config)
      const url = new URL(auth.url)
      assert.equal(url.origin + url.pathname, `${issuer}/authorize`)
      const params = url.searchParams
      for (const [name, expected] of Object.entries({ client_id: clientId, redirect_uri: redirectUri,
        state: auth.state, nonce: auth.nonce, response_type: 'code', code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(auth.codeVerifier).digest('base64url') })) {
        assert.equal(params.get(name), expected)
      }
      nonce = scenario === 'nonce' ? 'wrong-nonce' : auth.nonce
      corruptSignature = scenario === 'signature'
      invalidProfile = scenario === 'invalid-profile'
      // Behind a proxy, the incoming URL need not have the registered origin or path.
      const currentUrl = new URL('http://internal.invalid/callback')
      currentUrl.search = new URLSearchParams({ code: 'test-code', state: scenario === 'state' ? 'wrong-state' : auth.state })
      const result = handleCallback({
        ...config, ...auth, nicknameClaim: 'nickname', idClaim: 'sub',
        fullNameClaim: 'name', phoneClaim: 'phone_number', avatarClaim: 'picture', currentUrl,
      })
      if (['success', 'invalid-profile'].includes(scenario)) {
        const identity = await result
        assert.equal(identity.sub, 'subject')
        assert.equal(identity.email, 'test@example.invalid')
        assert.equal(identity.nickname, '测试员')
        assert.equal(identity.fullName, scenario === 'success' ? '测试姓名' : '')
        assert.equal(identity.phone, scenario === 'success' ? '+8613800138000' : '')
        assert.equal(identity.avatarUrl, scenario === 'success' ? 'https://cdn.invalid/avatar.png' : '')
        assert.equal(identity.oidcId, 'subject')
        assert.equal(identity.claims.nonce, nonce)
        assert.equal(identity.tokens.accessToken, 'access')
        assert.equal(identity.tokens.refreshToken, 'refresh')
        assert.ok(identity.tokens.expiresAt > Date.now())
      } else {
        await assert.rejects(result, err => new RegExp(scenario, 'i').test(`${err.message} ${err.cause?.message}`))
      }
      assert.equal(tokenRequests.length, scenario === 'state' ? 0 : 1)
      if (tokenRequests.length) {
        assert.deepEqual(tokenRequests[0].getAll('redirect_uri'), [redirectUri])
        assert.equal(tokenRequests[0].get('code_verifier'), auth.codeVerifier)
        assert.equal(tokenRequests[0].get('code'), 'test-code')
      }
    })
  }
})

test('token 端点报错时摊平出 error/description/status，不只留一句笼统 message', async t => {
  clearDiscoveryCache()
  t.after(clearDiscoveryCache)
  t.mock.method(globalThis, 'fetch', async url => {
    switch (String(url)) {
      case `${issuer}/.well-known/openid-configuration`:
        return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` })
      case `${issuer}/keys`:
        return Response.json({ keys: [] })
      case `${issuer}/token`:
        return Response.json({ error: 'unauthorized_client', error_description: 'Invalid client or Invalid client credentials' }, { status: 401 })
      default: throw new Error(`unexpected provider request: ${url}`)
    }
  })
  const auth = await buildAuthUrl(config)
  const currentUrl = new URL(`${redirectUri}?code=test-code&state=${encodeURIComponent(auth.state)}`)
  const error = await handleCallback({ ...config, ...auth, currentUrl }).then(() => null, e => e)
  const fields = errorLogFields(error)
  assert.equal(fields.errName, 'ResponseBodyError')
  assert.equal(fields.oauthError, 'unauthorized_client')
  assert.equal(fields.oauthErrorDescription, 'Invalid client or Invalid client credentials')
  assert.equal(fields.status, 401)
  // message 本身不含这些信息 —— 只记 message 就是这个用例要防住的那种日志
  assert.doesNotMatch(fields.err, /unauthorized_client/)
})

test('safeReturnTo 只留同源路径与查询，剥 hash，拒绝重定向逃逸', () => {
  assert.equal(safeReturnTo('/c/x?q=1#h'), '/c/x?q=1')
  assert.equal(safeReturnTo('/'), '/')
  assert.equal(safeReturnTo(null), '/')
  assert.equal(safeReturnTo(''), '/')
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/\t/evil.example', '/\n/evil.example', '/\u007f']) {
    assert.equal(safeReturnTo(bad), '/', bad)
  }
})
