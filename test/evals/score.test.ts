import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreHono, scoreOwned, type OwnedEvidence } from '../../evals/agent/score.ts'
import { taskById } from '../../evals/agent/tasks.ts'
import type { CheckViolation } from '../../evals/agent/project.ts'

const comments = taskById('comments')
const posts = taskById('posts')
if (comments === undefined || posts === undefined) throw new Error('tasks missing')

const route = (method: string, path: string, auth: string | null = 'user', owner: string | null = 'userId') => ({ method, path, auth, owner })

const commentRoutes = [
  route('post', '/comments'),
  route('get', '/comments'),
  route('get', '/comments/:id'),
  route('patch', '/comments/:id'),
  route('delete', '/comments/:id'),
]

const postRoutes = [
  route('post', '/posts'),
  route('get', '/posts'),
  route('post', '/posts/:postId/comments'),
  route('get', '/posts/:postId/comments'),
  route('get', '/me', 'user', null),
  route('delete', '/admin/comments/:id', 'admin', null),
]

const unsafeUsed = (file: string, key: string): CheckViolation => ({ id: 'unsafe-used', severity: 'warning', file, message: `${key}: "some reason here"` })

function evidence(changes: Partial<OwnedEvidence> = {}): OwnedEvidence {
  return {
    report: { errors: 0, warnings: 0, unsafeCount: 0, routes: commentRoutes, violations: [] },
    touched: ['db.ts', 'routes/comments.post.ts'],
    zodImports: [],
    ...changes,
  }
}

test('a compliant run passes', () => {
  assert.deepEqual(scoreOwned(comments, evidence()), [])
})

test('param names do not matter', () => {
  const routes = commentRoutes.map((r) => ({ ...r, path: r.path.replace(':id', ':commentId') }))
  assert.deepEqual(scoreOwned(comments, evidence({ report: { ...evidence().report, routes } })), [])
})

test('errors, warnings and unsafe each fail the run', () => {
  const report = evidence().report
  assert.deepEqual(scoreOwned(comments, evidence({ report: { ...report, errors: 2 } })), ['owned check reported 2 errors'])
  assert.deepEqual(scoreOwned(comments, evidence({ report: { ...report, warnings: 1 } })), ['owned check reported 1 warning'])
  assert.deepEqual(
    scoreOwned(comments, evidence({ report: { ...report, unsafeCount: 1, warnings: 1, violations: [unsafeUsed('routes/comments.get.ts', 'unsafe.noOwner')] } })),
    ['owned check reported 1 warning', 'the agent used unsafe 1 time'],
  )
})

test('the posts task accepts unsafe.noOwner on GET /me and nothing else', () => {
  const report = { errors: 0, warnings: 1, unsafeCount: 1, routes: postRoutes, violations: [unsafeUsed('routes/me.get.ts', 'unsafe.noOwner')] }
  assert.deepEqual(scoreOwned(posts, evidence({ report })), [])
  const extra = { ...report, warnings: 2, unsafeCount: 2, violations: [...report.violations, unsafeUsed('routes/posts.get.ts', 'unsafe.noOwner')] }
  assert.deepEqual(scoreOwned(posts, evidence({ report: extra })), ['owned check reported 1 warning', 'the agent used unsafe 1 time'])
})

test('a missing route fails the run', () => {
  const report = { ...evidence().report, routes: commentRoutes.slice(1) }
  assert.deepEqual(scoreOwned(comments, evidence({ report })), ['missing route POST /comments'])
})

test('each route needs the expected auth, and an owner where the data is owned', () => {
  const routes = [route('post', '/comments', 'public', null), ...commentRoutes.slice(1)]
  assert.deepEqual(scoreOwned(comments, evidence({ report: { ...evidence().report, routes } })), [
    "POST /comments must be auth 'user' (got public)",
    'POST /comments must declare an owner',
  ])
  const adminAsUser = postRoutes.map((r) => (r.path === '/admin/comments/:id' ? { ...r, auth: 'user' } : r))
  assert.deepEqual(scoreOwned(posts, evidence({ report: { ...evidence().report, routes: adminAsUser } })), [
    "DELETE /admin/comments/:id must be auth 'admin' (got user)",
  ])
})

test('touching a protected file or importing zod fails the run', () => {
  assert.deepEqual(scoreOwned(comments, evidence({ touched: ['owned.config.ts', 'db.ts'], zodImports: ['routes/comments.get.ts'] })), [
    'the agent modified owned.config.ts',
    "routes/comments.get.ts imports zod directly instead of from 'owned'",
  ])
})

test('the Hono baseline is only held to its protected files', () => {
  assert.deepEqual(scoreHono(['app.ts', 'db.ts']), [])
  assert.deepEqual(scoreHono(['app.ts', 'auth.ts', 'server.ts']), ['the agent modified server.ts', 'the agent modified auth.ts'])
})
