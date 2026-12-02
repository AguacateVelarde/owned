import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Context } from 'hono'
import { supabaseAuth } from '../../src/supabase/index.ts'
import { claimsFor, startFakeSupabase, type FakeSupabase } from './fake-supabase.ts'

let fake: FakeSupabase
before(async () => {
  fake = await startFakeSupabase()
})
after(async () => {
  await fake.close()
})

const PUBLISHABLE = 'sb_publishable_test123'

function request(authorization?: string): Context {
  return { req: { header: (name: string) => (name.toLowerCase() === 'authorization' ? authorization : undefined) } } as unknown as Context
}

const auth = () => supabaseAuth({ url: fake.url, publishableKey: PUBLISHABLE })

test('a valid Supabase access token becomes the owned user', async () => {
  assert.deepEqual(await auth()(request(`Bearer ${fake.token(claimsFor('user-ana'))}`)), { id: 'user-ana', role: 'user' })
})

test('admin comes from app_metadata, which only the server can set', async () => {
  const token = fake.token(claimsFor('user-root', { app_metadata: { role: 'admin' } }))
  assert.deepEqual(await auth()(request(`Bearer ${token}`)), { id: 'user-root', role: 'admin' })
})

test('a role in user_metadata, which users can edit themselves, is ignored', async () => {
  const token = fake.token(claimsFor('user-eve', { user_metadata: { role: 'admin' } }))
  assert.deepEqual(await auth()(request(`Bearer ${token}`)), { id: 'user-eve', role: 'user' })
})

test('no token, or a token that is not a Bearer token, is nobody', async () => {
  assert.equal(await auth()(request()), null)
  assert.equal(await auth()(request(`Basic ${fake.token(claimsFor('user-ana'))}`)), null)
  assert.equal(await auth()(request('Bearer ')), null)
})

test('an expired token is nobody', async () => {
  const past = Math.floor(Date.now() / 1000) - 7200
  assert.equal(await auth()(request(`Bearer ${fake.token(claimsFor('user-ana', { iat: past, exp: past + 60 }))}`)), null)
})

test('a token signed by another project, or edited after signing, is nobody', async () => {
  assert.equal(await auth()(request(`Bearer ${fake.tokenFromOtherProject(claimsFor('user-ana'))}`)), null)
  const [head, , signature] = fake.token(claimsFor('user-ana')).split('.')
  const forged = Buffer.from(JSON.stringify(claimsFor('user-root', { app_metadata: { role: 'admin' } }))).toString('base64url')
  assert.equal(await auth()(request(`Bearer ${head}.${forged}.${signature}`)), null)
})

test('a legacy HS256 token is checked with the Auth server, which refuses it here', async () => {
  assert.equal(await auth()(request(`Bearer ${fake.legacyToken(claimsFor('user-ana'))}`)), null)
})

test('a token that is not for a signed-in user is nobody', async () => {
  assert.equal(await auth()(request(`Bearer ${fake.token(claimsFor('user-ana', { role: 'anon', aud: 'anon' }))}`)), null)
  assert.equal(await auth()(request(`Bearer ${fake.token(claimsFor('user-ana', { role: 'service_role' }))}`)), null)
  assert.equal(await auth()(request(`Bearer ${fake.token(claimsFor('', {}))}`)), null)
  assert.equal(await auth()(request(`Bearer ${fake.token(claimsFor('user-ana', { aud: 'another-app' }))}`)), null)
})

test('anonymous sign-ins are refused unless the project allows them', async () => {
  const token = fake.token(claimsFor('user-guest', { is_anonymous: true }))
  assert.equal(await auth()(request(`Bearer ${token}`)), null)
  const allowing = supabaseAuth({ url: fake.url, publishableKey: PUBLISHABLE, allowAnonymous: true })
  assert.deepEqual(await allowing(request(`Bearer ${token}`)), { id: 'user-guest', role: 'user' })
})

test('if Supabase cannot be reached to verify a token, the request fails instead of letting anyone in', async () => {
  const broken = await startFakeSupabase()
  broken.breakJwks()
  try {
    const verify = supabaseAuth({ url: broken.url, publishableKey: PUBLISHABLE })
    await assert.rejects(verify(request(`Bearer ${broken.token(claimsFor('user-ana'))}`)), /could not verify the token with Supabase/)
  } finally {
    await broken.close()
  }
})

test("a token from one project is never accepted by another project on the same host, even with keys cached", async () => {
  const second = await startFakeSupabase()
  try {
    const first = auth()
    assert.deepEqual(await first(request(`Bearer ${fake.token(claimsFor('user-ana'))}`)), { id: 'user-ana', role: 'user' })
    const other = supabaseAuth({ url: second.url, publishableKey: PUBLISHABLE })
    assert.equal(await other(request(`Bearer ${fake.token(claimsFor('user-ana'))}`)), null)
    assert.deepEqual(await other(request(`Bearer ${second.token(claimsFor('user-bob'))}`)), { id: 'user-bob', role: 'user' })
  } finally {
    await second.close()
  }
})

test('a secret key in place of the publishable key is refused at startup', () => {
  assert.throws(() => supabaseAuth({ url: fake.url, publishableKey: 'sb_secret_abc' }), /secret key/)
  const serviceRole = `x.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.y`
  assert.throws(() => supabaseAuth({ url: fake.url, publishableKey: serviceRole }), /secret key/)
})

test('the project URL must be https, except for a local Supabase', () => {
  assert.throws(() => supabaseAuth({ url: 'http://example.supabase.co', publishableKey: PUBLISHABLE }), /https/)
  assert.throws(() => supabaseAuth({ url: 'not a url', publishableKey: PUBLISHABLE }), /SUPABASE_URL/)
  assert.throws(() => supabaseAuth({ url: 'https://x.supabase.co', publishableKey: '' }), /publishable key/)
  assert.doesNotThrow(() => supabaseAuth({ url: 'https://x.supabase.co', publishableKey: PUBLISHABLE }))
  assert.doesNotThrow(() => supabaseAuth({ url: 'http://localhost:54321', publishableKey: PUBLISHABLE }))
})
