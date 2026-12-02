import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { analyzeRoute } from '../src/contract/analyze.ts'

const handler = () => ({})
const note = z.object({ id: z.string(), userId: z.string(), text: z.string() })

const exposureOf = (file: string, def: Record<string, unknown>) => analyzeRoute(file, def).exposure

test('a resource route checks the owner before the handler runs', () => {
  const exposure = exposureOf('notes.$id.delete.ts', {
    auth: 'user',
    input: { params: z.object({ id: z.string() }) },
    load: () => ({}),
    owner: 'userId',
    output: z.object({ ok: z.literal(true) }),
    handler,
  })
  assert.deepEqual(exposure, {
    ownership: { kind: 'owned', owner: 'userId', enforcement: 'before-handler' },
    fields: ['ok'],
    unsafe: [],
    input: { params: ['id'], query: [], body: [] },
  })
})

test('the input each route takes is listed by part, so a tool can build a request for it', () => {
  const exposure = exposureOf('notes.$id.patch.ts', {
    auth: 'user',
    input: { params: z.object({ id: z.string() }), query: z.object({ dryRun: z.boolean().optional() }), body: z.object({ text: z.string(), pinned: z.boolean() }) },
    load: () => ({}),
    owner: 'userId',
    output: note,
    handler,
  })
  assert.deepEqual(exposure?.input, { params: ['id'], query: ['dryRun'], body: ['text', 'pinned'] })
})

test('a list route filters other users out of the result', () => {
  const exposure = exposureOf('notes.get.ts', { auth: 'user', input: {}, owner: 'userId', output: z.array(note), handler })
  assert.deepEqual(exposure?.ownership, { kind: 'owned', owner: 'userId', enforcement: 'list-filter' })
  assert.deepEqual(exposure?.fields, ['id', 'userId', 'text'])
})

test("a GET that returns the caller's own record checks the owner in the response", () => {
  const exposure = exposureOf('me.get.ts', { auth: 'user', input: {}, owner: 'id', output: z.object({ id: z.string(), role: z.string() }), handler })
  assert.deepEqual(exposure?.ownership, { kind: 'owned', owner: 'id', enforcement: 'response' })
})

test('a create route checks the owner in the response', () => {
  const exposure = exposureOf('notes.post.ts', {
    auth: 'user',
    input: { body: z.object({ text: z.string() }) },
    owner: 'userId',
    output: note,
    handler,
  })
  assert.deepEqual(exposure?.ownership, { kind: 'owned', owner: 'userId', enforcement: 'response' })
})

test('public and admin routes have no owner comparison', () => {
  const output = z.object({ ok: z.boolean() })
  assert.deepEqual(exposureOf('health.get.ts', { auth: 'public', input: {}, output, handler })?.ownership, { kind: 'public' })
  assert.deepEqual(exposureOf('stats.get.ts', { auth: 'admin', input: {}, output, handler })?.ownership, { kind: 'admin' })
})

test('a user route without an owner reports the reason it gave', () => {
  const exposure = exposureOf('me.get.ts', {
    auth: 'user',
    input: {},
    output: z.object({ id: z.string() }),
    unsafe: { noOwner: 'returns only the caller from ctx.user' },
    handler,
  })
  assert.deepEqual(exposure?.ownership, { kind: 'not-owned', reason: 'returns only the caller from ctx.user' })
  assert.deepEqual(exposure?.unsafe, [{ key: 'unsafe.noOwner', reason: 'returns only the caller from ctx.user' }])
})

test('a user route with neither owner nor unsafe.noOwner is undeclared', () => {
  const exposure = exposureOf('me.get.ts', { auth: 'user', input: {}, output: z.object({ id: z.string() }), handler })
  assert.deepEqual(exposure?.ownership, { kind: 'undeclared' })
})

test('nested output fields are listed with their path', () => {
  const exposure = exposureOf('accounts.get.ts', {
    auth: 'public',
    input: {},
    output: z.object({ id: z.string(), plan: z.object({ name: z.string() }) }),
    handler,
  })
  assert.deepEqual(exposure?.fields, ['id', 'plan', 'plan.name'])
})

test('every exception is listed with its reason, exposed fields included', () => {
  const exposure = exposureOf('keys.post.ts', {
    auth: 'user',
    input: { body: z.object({ userId: z.string() }) },
    owner: 'userId',
    output: z.object({ userId: z.string(), apiKeyLast4: z.string() }),
    unsafe: { ownerFromClient: 'admins create keys for teammates', exposeSensitive: { apiKeyLast4: 'only the last four digits are shown' } },
    handler,
  })
  assert.deepEqual(exposure?.unsafe, [
    { key: 'unsafe.ownerFromClient', reason: 'admins create keys for teammates' },
    { key: 'unsafe.exposeSensitive.apiKeyLast4', reason: 'only the last four digits are shown' },
  ])
})

test('a route without a valid contract or file name has no exposure', () => {
  assert.equal(exposureOf('notes.get.ts', { auth: 'nobody' }), undefined)
  assert.equal(exposureOf('notes.txt', { auth: 'public', input: {}, output: z.object({}), handler }), undefined)
})
