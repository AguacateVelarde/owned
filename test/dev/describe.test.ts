import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeRoute, explainStatus } from '../../src/dev/describe.ts'
import type { CheckedRoute } from '../../src/check/format.ts'
import type { Ownership } from '../../src/contract/exposure.ts'

const NO_INPUT = { params: [], query: [], body: [] }

function route(method: CheckedRoute['method'], ownership: Ownership | null, shape: CheckedRoute['shape'] = 'list'): CheckedRoute {
  return {
    file: 'routes/x.ts',
    method,
    path: '/x',
    shape,
    auth: 'user',
    owner: null,
    exposure: ownership === null ? null : { ownership, fields: [], unsafe: [], input: NO_INPUT },
  }
}

const owned = (enforcement: 'before-handler' | 'list-filter' | 'response'): Ownership => ({ kind: 'owned', owner: 'userId', enforcement })

test('each route is described in one plain sentence about who can do what', () => {
  assert.equal(describeRoute(route('get', { kind: 'public' })), 'Anyone can call it, even without logging in.')
  assert.equal(describeRoute(route('delete', { kind: 'admin' }, 'resource')), 'Only admins can call it.')
  assert.equal(describeRoute(route('get', owned('list-filter'))), 'Each user sees only their own items.')
  assert.equal(describeRoute(route('get', owned('response'))), "Returns the caller's own record.")
  assert.equal(describeRoute(route('post', owned('response'), 'action')), "Saves it as the caller's, whatever the request says.")
  assert.equal(describeRoute(route('get', owned('before-handler'), 'resource')), 'Only the owner can read it.')
  assert.equal(describeRoute(route('patch', owned('before-handler'), 'resource')), 'Only the owner can change it.')
  assert.equal(describeRoute(route('put', owned('before-handler'), 'resource')), 'Only the owner can change it.')
  assert.equal(describeRoute(route('delete', owned('before-handler'), 'resource')), 'Only the owner can delete it.')
  assert.equal(describeRoute(route('post', owned('before-handler'), 'resource')), 'Only the owner can add to it.')
  assert.equal(
    describeRoute(route('get', { kind: 'not-owned', reason: 'returns aggregate counts only' })),
    'Any logged-in user, with no owner check. The reason given: "returns aggregate counts only".',
  )
  assert.equal(describeRoute(route('get', { kind: 'undeclared' })), 'Any logged-in user. It has no owner yet, so owned check reports an error.')
  assert.equal(describeRoute(route('get', null)), 'Has errors. Fix them and owned will serve it.')
})

test('every answer from the API is explained in plain words', () => {
  assert.equal(explainStatus(200, [], true), 'It worked.')
  assert.equal(explainStatus(401, {}, true), 'Nobody is logged in. Pick a user to send it as.')
  assert.equal(explainStatus(401, {}, false), 'Nobody is logged in. Test users only work when owned dev runs with NODE_ENV=test.')
  assert.equal(explainStatus(403, {}, true), 'Only admins can do this.')
  assert.equal(
    explainStatus(404, {}, true),
    "Not found, or it belongs to someone else. owned answers the same in both cases, so nobody can tell which.",
  )
  assert.equal(
    explainStatus(400, { error: { code: 'invalid_input', message: 'invalid input', fields: { 'body.text': 'Required' } } }, true),
    "The request doesn't match what this route accepts. body.text: Required",
  )
  assert.equal(explainStatus(415, {}, true), 'Send the body as JSON.')
  assert.equal(explainStatus(413, {}, true), 'The body is larger than 1 MB.')
  assert.equal(explainStatus(409, { error: { code: 'conflict', message: 'title already used' } }, true), 'The route said no: title already used')
  assert.equal(explainStatus(500, {}, true), 'Something broke inside the route. The terminal running owned dev shows what happened.')
  assert.equal(explainStatus(503, {}, true), "owned isn't serving right now. Fix the errors shown above and it starts again.")
})

test('explainStatus has no outside references, so the page can run its own copy', () => {
  const copy = new Function(`return (${explainStatus.toString()})`)() as typeof explainStatus
  assert.equal(copy(404, {}, true), explainStatus(404, {}, true))
})
