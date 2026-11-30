import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Context } from 'hono'
import { z } from 'zod'
import { httpError } from '../../src/index.ts'
import { createApp, servedRoute } from '../../src/runtime/app.ts'
import { analyzeRoute } from '../../src/contract/analyze.ts'

type Def = Record<string, unknown>

const headerUser = (c: Context) => {
  const id = c.req.header('x-user-id')
  return id === undefined ? null : { id, role: c.req.header('x-user-role') ?? 'user' }
}

function build(routes: Record<string, Def>, authenticate: (c: Context) => unknown = headerUser) {
  const logged: string[] = []
  const served = Object.entries(routes).map(([file, def]) => {
    const analysis = analyzeRoute(file, def)
    const errors = analysis.violations.filter((v) => v.severity === 'error')
    assert.deepEqual(errors, [], `${file} must be a valid route for this test`)
    const route = servedRoute(analysis)
    assert.ok(route !== undefined)
    return route
  })
  const app = createApp({ authenticate, routes: served, log: (message) => logged.push(message) })
  const call = async (method: string, path: string, options: { user?: string; role?: string; body?: string; type?: string } = {}) => {
    const headers: Record<string, string> = {}
    if (options.user !== undefined) headers['x-user-id'] = options.user
    if (options.role !== undefined) headers['x-user-role'] = options.role
    if (options.body !== undefined) headers['content-type'] = options.type ?? 'application/json'
    const response = await app.request(path, { method, headers, ...(options.body === undefined ? {} : { body: options.body }) })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  return { call, logged }
}

const errorOf = (body: Record<string, unknown>) => (body.error as { code: string; message: string; fields?: Record<string, string> })

const note = z.object({ id: z.string(), userId: z.string(), text: z.string() })
const notes = [
  { id: 'n1', userId: 'ana', text: 'hi', passwordHash: 'x' },
  { id: 'n2', userId: 'bob', text: 'yo', passwordHash: 'y' },
]
const findNote = ({ params }: { params: { id: string } }) => notes.find((n) => n.id === params.id) ?? null

const getNote: Def = {
  auth: 'user',
  input: { params: z.object({ id: z.string() }) },
  load: findNote,
  owner: 'userId',
  output: note,
  handler: ({ resource }: { resource: unknown }) => resource,
}

const health: Def = { auth: 'public', input: {}, output: z.object({ ok: z.boolean(), user: z.string().nullable() }), handler: ({ user }: { user?: { id: string } }) => ({ ok: true, user: user?.id ?? null }) }

describe('authentication', () => {
  test('a user route without a user answers 401', async () => {
    const { call } = build({ 'notes.$id.get.ts': getNote })
    const res = await call('GET', '/notes/n1')
    assert.equal(res.status, 401)
    assert.deepEqual(res.body, { error: { code: 'unauthorized', message: 'unauthorized' } })
  })

  test('an authenticator that throws is a 500, not a 401', async () => {
    const { call, logged } = build({ 'notes.$id.get.ts': getNote }, () => {
      throw new Error('session store down')
    })
    const res = await call('GET', '/notes/n1', { user: 'ana' })
    assert.equal(res.status, 500)
    assert.deepEqual(res.body, { error: { code: 'internal_error', message: 'internal error' } })
    assert.match(logged.join('\n'), /session store down/)
  })

  test('an authenticator that returns a user without an id is a 500', async () => {
    const { call, logged } = build({ 'notes.$id.get.ts': getNote }, () => ({ role: 'admin' }))
    assert.equal((await call('GET', '/notes/n1')).status, 500)
    assert.match(logged.join('\n'), /authenticate must return \{ id, role\? \} or null/)
  })

  test('admin routes answer 403 to other roles and run for admins', async () => {
    const stats: Def = { auth: 'admin', input: {}, output: z.object({ count: z.number() }), handler: () => ({ count: 2 }) }
    const { call } = build({ 'stats.get.ts': stats })
    assert.equal((await call('GET', '/stats')).status, 401)
    const forbidden = await call('GET', '/stats', { user: 'ana' })
    assert.equal(forbidden.status, 403)
    assert.equal(errorOf(forbidden.body).code, 'forbidden')
    assert.deepEqual((await call('GET', '/stats', { user: 'root', role: 'admin' })).body, { count: 2 })
  })

  test('public routes run with or without a user', async () => {
    const { call } = build({ 'health.get.ts': health })
    assert.deepEqual((await call('GET', '/health')).body, { ok: true, user: null })
    assert.deepEqual((await call('GET', '/health', { user: 'ana' })).body, { ok: true, user: 'ana' })
  })
})

describe('input', () => {
  const create: Def = {
    auth: 'user',
    input: { body: z.object({ text: z.string().min(1) }) },
    owner: 'userId',
    output: note,
    handler: ({ input, user }: { input: { body: Record<string, unknown> }; user: { id: string } }) => ({ id: 'n9', userId: user.id, text: JSON.stringify(input.body) }),
  }

  test('a body that fails the schema is a 400 with one message per field', async () => {
    const { call } = build({ 'notes.post.ts': create })
    const res = await call('POST', '/notes', { user: 'ana', body: '{"text":""}' })
    assert.equal(res.status, 400)
    const error = errorOf(res.body)
    assert.equal(error.code, 'invalid_input')
    assert.deepEqual(Object.keys(error.fields ?? {}), ['body.text'])
  })

  test('malformed JSON is a 400', async () => {
    const { call } = build({ 'notes.post.ts': create })
    const res = await call('POST', '/notes', { user: 'ana', body: '{"text":' })
    assert.equal(res.status, 400)
    assert.equal(errorOf(res.body).code, 'invalid_input')
  })

  test('a body that is not JSON is a 415', async () => {
    const { call } = build({ 'notes.post.ts': create })
    const res = await call('POST', '/notes', { user: 'ana', body: 'text=hi', type: 'application/x-www-form-urlencoded' })
    assert.equal(res.status, 415)
    assert.equal(errorOf(res.body).code, 'unsupported_media_type')
  })

  test('undeclared body keys never reach the handler', async () => {
    const { call } = build({ 'notes.post.ts': create })
    const res = await call('POST', '/notes', { user: 'ana', body: '{"text":"hi","userId":"bob","admin":true}' })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { id: 'n9', userId: 'ana', text: '{"text":"hi"}' })
  })

  test('query strings are parsed by their schema', async () => {
    const search: Def = {
      auth: 'public',
      input: { query: z.object({ limit: z.coerce.number().int().max(50) }) },
      output: z.object({ limit: z.number() }),
      handler: ({ input }: { input: { query: { limit: number } } }) => ({ limit: input.query.limit }),
    }
    const { call } = build({ 'search.get.ts': search })
    assert.deepEqual((await call('GET', '/search?limit=10')).body, { limit: 10 })
    const res = await call('GET', '/search?limit=500')
    assert.equal(res.status, 400)
    assert.deepEqual(Object.keys(errorOf(res.body).fields ?? {}), ['query.limit'])
  })

  test('params are parsed by their schema', async () => {
    const byNumber: Def = {
      auth: 'public',
      input: { params: z.object({ n: z.coerce.number().int() }) },
      load: ({ params }: { params: { n: number } }) => ({ n: params.n }),
      output: z.object({ n: z.number() }),
      handler: ({ resource }: { resource: { n: number } }) => resource,
    }
    const { call } = build({ 'numbers.$n.get.ts': byNumber })
    assert.deepEqual((await call('GET', '/numbers/7')).body, { n: 7 })
    assert.equal((await call('GET', '/numbers/seven')).status, 400)
  })
})

describe('ownership of one resource', () => {
  test('the owner reads their resource', async () => {
    const { call } = build({ 'notes.$id.get.ts': getNote })
    assert.deepEqual((await call('GET', '/notes/n1', { user: 'ana' })).body, { id: 'n1', userId: 'ana', text: 'hi' })
  })

  test("another user's resource is a 404 identical to a missing one", async () => {
    const { call } = build({ 'notes.$id.get.ts': getNote })
    const foreign = await call('GET', '/notes/n2', { user: 'ana' })
    const missing = await call('GET', '/notes/nope', { user: 'ana' })
    assert.equal(foreign.status, 404)
    assert.deepEqual(foreign, missing)
    assert.deepEqual(missing.body, { error: { code: 'not_found', message: 'not found' } })
  })

  test('a resource with no owner value is denied', async () => {
    const orphan: Def = { ...getNote, load: () => ({ id: 'n3', userId: null, text: 'x' }) }
    const { call } = build({ 'notes.$id.get.ts': orphan })
    assert.equal((await call('GET', '/notes/n3', { user: 'ana' })).status, 404)
  })

  test('owners compare as strings, so numeric ids match', async () => {
    const numeric: Def = { ...getNote, load: () => ({ id: 'n4', userId: 7, text: 'x' }), output: z.object({ id: z.string(), userId: z.number(), text: z.string() }) }
    const { call } = build({ 'notes.$id.get.ts': numeric })
    assert.equal((await call('GET', '/notes/n4', { user: '7' })).status, 200)
  })

  test('a user route compares the owner even for an admin caller', async () => {
    const { call } = build({ 'notes.$id.get.ts': getNote })
    assert.equal((await call('GET', '/notes/n2', { user: 'root', role: 'admin' })).status, 404)
  })

  test('admin routes load the resource but skip the owner comparison', async () => {
    const adminDelete: Def = {
      auth: 'admin',
      input: { params: z.object({ id: z.string() }) },
      load: findNote,
      output: z.object({ deleted: z.string() }),
      handler: ({ resource }: { resource: { id: string } }) => ({ deleted: resource.id }),
    }
    const { call } = build({ 'notes.$id.delete.ts': adminDelete })
    assert.deepEqual((await call('DELETE', '/notes/n2', { user: 'root', role: 'admin' })).body, { deleted: 'n2' })
    assert.equal((await call('DELETE', '/notes/nope', { user: 'root', role: 'admin' })).status, 404)
  })
})

describe('ownership after the handler', () => {
  test('a create that returns another owner is a 500', async () => {
    const forged: Def = { auth: 'user', input: {}, owner: 'userId', output: note, handler: () => ({ id: 'n5', userId: 'bob', text: 'x' }) }
    const { call, logged } = build({ 'notes.post.ts': forged })
    const res = await call('POST', '/notes', { user: 'ana' })
    assert.equal(res.status, 500)
    assert.match(logged.join('\n'), /POST \/notes returned userId "bob", not the caller/)
  })

  test("a list drops other users' items", async () => {
    const list: Def = { auth: 'user', input: {}, owner: 'userId', output: z.array(note), handler: () => notes }
    const { call } = build({ 'notes.get.ts': list })
    const res = await call('GET', '/notes', { user: 'ana' })
    assert.deepEqual(res.body, [{ id: 'n1', userId: 'ana', text: 'hi' }])
  })

  test('a list item without the owner field is a 500', async () => {
    const list: Def = { auth: 'user', input: {}, owner: 'userId', output: z.array(z.object({ id: z.string() })), handler: () => [{ id: 'n1' }] }
    const { call, logged } = build({ 'notes.get.ts': list })
    assert.equal((await call('GET', '/notes', { user: 'ana' })).status, 500)
    assert.match(logged.join('\n'), /GET \/notes returned an item without userId/)
  })

  test("a GET that returns the caller's own record is verified like a create", async () => {
    const me: Def = { auth: 'user', input: {}, owner: 'id', output: z.object({ id: z.string() }), handler: ({ user }: { user: { id: string } }) => ({ id: user.id }) }
    const { call } = build({ 'me.get.ts': me })
    assert.deepEqual(await call('GET', '/me', { user: 'ana' }), { status: 200, body: { id: 'ana' } })
    const other: Def = { ...me, handler: () => ({ id: 'bob' }) }
    const forged = build({ 'me.get.ts': other })
    assert.equal((await forged.call('GET', '/me', { user: 'ana' })).status, 500)
    assert.match(forged.logged.join('\n'), /GET \/me returned id "bob", not the caller/)
  })

  test('a user route with unsafe.noOwner is not compared', async () => {
    const me: Def = {
      auth: 'user',
      input: {},
      output: z.object({ id: z.string() }),
      unsafe: { noOwner: 'returns only the caller from ctx.user' },
      handler: ({ user }: { user: { id: string } }) => ({ id: user.id }),
    }
    const { call } = build({ 'me.get.ts': me })
    assert.deepEqual((await call('GET', '/me', { user: 'ana' })).body, { id: 'ana' })
  })
})

describe('output', () => {
  test('undeclared fields are stripped from the response', async () => {
    const { call } = build({ 'notes.$id.get.ts': getNote })
    const res = await call('GET', '/notes/n1', { user: 'ana' })
    assert.equal('passwordHash' in res.body, false)
  })

  test('a response that does not match output is a 500', async () => {
    const wrong: Def = { auth: 'public', input: {}, output: z.object({ ok: z.boolean() }), handler: () => ({ ok: 'yes' }) }
    const { call, logged } = build({ 'health.get.ts': wrong })
    assert.equal((await call('GET', '/health')).status, 500)
    assert.match(logged.join('\n'), /GET \/health returned a value that does not match output/)
  })
})

describe('errors', () => {
  const failing = (error: unknown): Def => ({
    auth: 'public',
    input: {},
    output: z.object({ ok: z.boolean() }),
    handler: () => {
      throw error
    },
  })

  test('httpError with a 4xx status becomes that response', async () => {
    const { call } = build({ 'titles.post.ts': failing(httpError(409, 'conflict', 'title already used')) })
    const res = await call('POST', '/titles')
    assert.equal(res.status, 409)
    assert.deepEqual(res.body, { error: { code: 'conflict', message: 'title already used' } })
  })

  test('httpError outside 4xx becomes a generic 500', async () => {
    const { call } = build({ 'health.get.ts': failing(httpError(503, 'down', 'maintenance')) })
    const res = await call('GET', '/health')
    assert.equal(res.status, 500)
    assert.equal(errorOf(res.body).code, 'internal_error')
  })

  test('anything else thrown is a logged 500 that leaks nothing', async () => {
    const { call, logged } = build({ 'health.get.ts': failing(new Error('db password is hunter2')) })
    const res = await call('GET', '/health')
    assert.deepEqual(res.body, { error: { code: 'internal_error', message: 'internal error' } })
    assert.match(logged.join('\n'), /hunter2/)
  })

  test('an unknown path is a 404 in the same envelope', async () => {
    const { call } = build({ 'health.get.ts': health })
    assert.deepEqual(await call('GET', '/nowhere'), { status: 404, body: { error: { code: 'not_found', message: 'not found' } } })
  })
})

describe('routing', () => {
  test('a static segment wins over a param, whatever the order', async () => {
    const me: Def = {
      auth: 'user',
      input: {},
      output: z.object({ who: z.string() }),
      unsafe: { noOwner: 'returns only the caller from ctx.user' },
      handler: () => ({ who: 'me' }),
    }
    const { call } = build({ 'notes.$id.get.ts': getNote, 'notes.me.get.ts': me })
    assert.deepEqual((await call('GET', '/notes/me', { user: 'ana' })).body, { who: 'me' })
    assert.equal((await call('GET', '/notes/n1', { user: 'ana' })).status, 200)
  })
})
