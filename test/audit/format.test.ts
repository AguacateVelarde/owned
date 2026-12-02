import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatAudit } from '../../src/audit/format.ts'
import type { CheckedRoute } from '../../src/check/format.ts'
import type { Violation } from '../../src/contract/rules.ts'

const health: CheckedRoute = {
  file: 'routes/health.get.ts',
  method: 'get',
  path: '/health',
  shape: 'list',
  auth: 'public',
  owner: null,
  exposure: { ownership: { kind: 'public' }, fields: ['ok'], unsafe: [], input: { params: [], query: [], body: [] } },
}
const listNotes: CheckedRoute = {
  file: 'routes/notes.get.ts',
  method: 'get',
  path: '/notes',
  shape: 'list',
  auth: 'user',
  owner: 'userId',
  exposure: { ownership: { kind: 'owned', owner: 'userId', enforcement: 'list-filter' }, fields: ['id', 'userId', 'text'], unsafe: [], input: { params: [], query: [], body: [] } },
}
const createNote: CheckedRoute = {
  file: 'routes/notes.post.ts',
  method: 'post',
  path: '/notes',
  shape: 'action',
  auth: 'user',
  owner: 'userId',
  exposure: { ownership: { kind: 'owned', owner: 'userId', enforcement: 'response' }, fields: ['id', 'userId', 'text'], unsafe: [], input: { params: [], query: [], body: [] } },
}
const deleteNote: CheckedRoute = {
  file: 'routes/notes.$id.delete.ts',
  method: 'delete',
  path: '/notes/:id',
  shape: 'resource',
  auth: 'user',
  owner: 'userId',
  exposure: { ownership: { kind: 'owned', owner: 'userId', enforcement: 'before-handler' }, fields: ['ok'], unsafe: [], input: { params: [], query: [], body: [] } },
}
const stats: CheckedRoute = {
  file: 'routes/stats.get.ts',
  method: 'get',
  path: '/stats',
  shape: 'list',
  auth: 'admin',
  owner: null,
  exposure: { ownership: { kind: 'admin' }, fields: ['users'], unsafe: [], input: { params: [], query: [], body: [] } },
}
const me: CheckedRoute = {
  file: 'routes/me.get.ts',
  method: 'get',
  path: '/me',
  shape: 'list',
  auth: 'user',
  owner: null,
  exposure: {
    ownership: { kind: 'not-owned', reason: 'returns only the caller from ctx.user' },
    fields: ['id'],
    unsafe: [{ key: 'unsafe.noOwner', reason: 'returns only the caller from ctx.user' }],
    input: { params: [], query: [], body: [] },
  },
}
const broken: CheckedRoute = {
  file: 'routes/orders.$id.delete.ts',
  method: 'delete',
  path: '/orders/:id',
  shape: 'resource',
  auth: null,
  owner: null,
  exposure: null,
}

function failure(file: string, id: Violation['id'] = 'load-required'): Violation {
  return { rule: 3, id, severity: 'error', file, message: 'm', fix: 'f' }
}

const unsafeWarning: Violation = { rule: 14, id: 'unsafe-used', severity: 'warning', file: 'routes/me.get.ts', message: 'm', fix: 'f' }

test('a clean project reads as one table, then the ownership notes and totals', () => {
  const out = formatAudit({ routes: [health, listNotes, createNote, deleteNote], violations: [] })
  assert.equal(
    out,
    [
      'owned audit: a contract report, not a professional security audit',
      '',
      'PUBLIC  GET     /health     ok',
      '                returns ok',
      'USER    GET     /notes      ok  owner: userId (filtered in memory ⚠)',
      '                returns id, userId, text',
      'USER    POST    /notes      ok  owner: userId (verified in response)',
      '                returns id, userId, text',
      'USER    DELETE  /notes/:id  ok  owner: userId (verified before handler)',
      '                returns ok',
      '',
      '⚠ GET /notes  filtered in memory: use where userId = ctx.user.id in your query',
      '',
      '0 unsafe uses · 0 errors · 0 warnings',
      '',
    ].join('\n'),
  )
})

test('admin routes and routes without an owner say so', () => {
  const out = formatAudit({ routes: [stats, me], violations: [unsafeWarning] })
  assert.match(out, /^ADMIN {3}GET {5}\/stats {2}ok {2}admin only, no owner comparison$/m)
  assert.match(out, /^USER {4}GET {5}\/me {5}ok {2}no owner \(unsafe\.noOwner\)$/m)
})

test('every unsafe exception is listed with the reason it gave', () => {
  const out = formatAudit({ routes: [me], violations: [unsafeWarning] })
  assert.match(out, /\nunsafe exceptions:\n {2}GET \/me {2}unsafe\.noOwner: "returns only the caller from ctx\.user"\n/)
  assert.match(out, /1 unsafe use · 0 errors · 1 warning\n$/)
})

test('a route with errors shows how many and claims nothing about ownership', () => {
  const out = formatAudit({ routes: [deleteNote, broken], violations: [failure(broken.file), failure(broken.file, 'owner-required')] })
  assert.match(out, /^\? {7}DELETE {2}\/orders\/:id {2}✗ 2 errors$/m)
  assert.doesNotMatch(out, /\/orders\/:id.*owner:/)
  assert.match(out, /\n✗ 2 errors: run npx owned check for the fixes; owned dev and owned start refuse to boot until they are fixed\n/)
})

test('errors outside any route count in the totals', () => {
  const out = formatAudit({ routes: [health], violations: [failure('tsconfig.json', 'typecheck')] })
  assert.match(out, /^PUBLIC {2}GET {5}\/health {2}ok$/m)
  assert.match(out, /0 unsafe uses · 1 error · 0 warnings\n$/)
})

test('a project without routes says so', () => {
  assert.match(formatAudit({ routes: [], violations: [] }), /\nno routes yet\n/)
})

test('output without named fields has no returns line', () => {
  const tags: CheckedRoute = { ...health, path: '/tags', exposure: { ownership: { kind: 'public' }, fields: [], unsafe: [], input: { params: [], query: [], body: [] } } }
  const out = formatAudit({ routes: [tags], violations: [] })
  assert.doesNotMatch(out, /returns/)
})

test('a user route with no owner declared says so', () => {
  const undeclared: CheckedRoute = { ...me, exposure: { ownership: { kind: 'undeclared' }, fields: ['id'], unsafe: [], input: { params: [], query: [], body: [] } } }
  assert.match(formatAudit({ routes: [undeclared], violations: [] }), /\/me {2}ok {2}no owner declared$/m)
})

test('a list route with errors gets no query advice', () => {
  const out = formatAudit({ routes: [listNotes], violations: [failure(listNotes.file, 'list-output')] })
  assert.doesNotMatch(out, /filtered in memory/)
})
