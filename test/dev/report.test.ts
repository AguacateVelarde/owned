import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDevReport } from '../../src/dev/report.ts'
import type { CheckResult } from '../../src/check/format.ts'
import type { Violation } from '../../src/contract/rules.ts'

const result: CheckResult = {
  routes: [
    {
      file: 'routes/notes.$id.delete.ts',
      method: 'delete',
      path: '/notes/:id',
      shape: 'resource',
      auth: 'user',
      owner: 'userId',
      exposure: { ownership: { kind: 'owned', owner: 'userId', enforcement: 'before-handler' }, fields: ['ok'], unsafe: [], input: { params: ['id'], query: [], body: [] } },
    },
    { file: 'routes/stats.get.ts', method: 'get', path: '/stats', shape: 'list', auth: null, owner: null, exposure: null },
  ],
  violations: [],
}

const error: Violation = { rule: 3, id: 'load-required', severity: 'error', file: 'routes/stats.get.ts', message: 'm', fix: 'f' }

test('the report lists every route with its plain description, input and returned fields', () => {
  const report = buildDevReport({ result, status: 'serving', testUsers: true, internalPort: 51000 })
  assert.equal(report.status, 'serving')
  assert.equal(report.testUsers, true)
  assert.equal(report.internalPort, 51000)
  assert.deepEqual(report.counts, { errors: 0, warnings: 0, unsafeCount: 0 })
  assert.deepEqual(report.routes[0], {
    method: 'DELETE',
    path: '/notes/:id',
    file: 'routes/notes.$id.delete.ts',
    auth: 'user',
    description: 'Only the owner can delete it.',
    owner: 'userId',
    input: { params: ['id'], query: [], body: [] },
    fields: ['ok'],
    unsafe: [],
    errors: 0,
  })
  assert.deepEqual(report.routes[1], {
    method: 'GET',
    path: '/stats',
    file: 'routes/stats.get.ts',
    auth: null,
    description: 'Has errors. Fix them and owned will serve it.',
    owner: null,
    input: { params: [], query: [], body: [] },
    fields: [],
    unsafe: [],
    errors: 0,
  })
})

test('a project with errors reports them, counted per route', () => {
  const report = buildDevReport({ result: { ...result, violations: [error] }, status: 'down', testUsers: false, internalPort: null })
  assert.equal(report.status, 'down')
  assert.deepEqual(report.counts, { errors: 1, warnings: 0, unsafeCount: 0 })
  assert.deepEqual(report.violations, [error])
  assert.equal(report.routes[1]?.errors, 1)
})

test('before the first check finishes, the report says so and lists nothing', () => {
  assert.deepEqual(buildDevReport({ result: undefined, status: 'starting', testUsers: true, internalPort: null }), {
    status: 'starting',
    testUsers: true,
    internalPort: null,
    counts: { errors: 0, warnings: 0, unsafeCount: 0 },
    routes: [],
    violations: [],
  })
})
