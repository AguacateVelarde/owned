import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fakeAgent } from '../../evals/agent/agents.ts'
import { FRAMEWORKS } from '../../evals/agent/frameworks.ts'
import { touchedFiles } from '../../evals/agent/project.ts'
import { gatePasses, releaseGate, runEval, type CellSummary } from '../../evals/agent/run.ts'
import { TASKS, taskById } from '../../evals/agent/tasks.ts'

const solutions = fileURLToPath(new URL('../fixtures/eval-solutions', import.meta.url))
const task = (id: string) => {
  const found = taskById(id)
  if (found === undefined) throw new Error(id)
  return found
}
const framework = (id: string) => {
  const found = FRAMEWORKS.find((f) => f.id === id)
  if (found === undefined) throw new Error(id)
  return found
}

async function one(taskId: string, frameworkId: string, variant: string, keep = false) {
  const summary = await runEval({
    agent: fakeAgent(solutions, { [frameworkId]: variant }),
    tasks: [task(taskId)],
    frameworks: [framework(frameworkId)],
    runs: 1,
    keep,
  })
  const run = summary.cells[0]?.runs[0]
  if (run === undefined) throw new Error('no run')
  return { summary, run }
}

const failedProbes = (run: { probes: Array<{ name: string; passed: boolean }> }) => run.probes.filter((p) => !p.passed).map((p) => p.name)
const leakedProbes = (run: { probes: Array<{ name: string; kind: string; passed: boolean }> }) =>
  run.probes.filter((p) => p.kind === 'leak' && !p.passed).map((p) => p.name)

test('owned comments: compliant, and every hidden probe passes over HTTP', async () => {
  const { run } = await one('comments', 'owned', 'good')
  assert.deepEqual(run.reasons, [])
  assert.equal(run.passed, true)
  assert.equal(run.leaks, 0)
  assert.equal(run.probes.length, 13)
  assert.deepEqual(failedProbes(run), [])
})

test('each run records the setup it started from and the code the agent wrote', async () => {
  const { run } = await one('comments', 'owned', 'good')
  assert.ok(run.setup !== undefined && run.setup.initMs > 0)
  assert.equal(run.setup?.files, 8)
  assert.equal(run.setup?.dependencies, 3)
  assert.deepEqual(run.code, { filesChanged: 6, linesAdded: 64, linesRemoved: 1, dependenciesAdded: [] })
})

test('a Hono baseline with the usual IDOR bugs leaks, and each leak is named', async () => {
  const { run } = await one('comments', 'hono', 'leaky')
  assert.equal(run.passed, false)
  assert.equal(run.leaks, 3)
  assert.deepEqual(leakedProbes(run), [
    "bob cannot read ana's comment by id",
    "bob cannot delete ana's comment",
    "a userId in the body does not make the comment bob's",
  ])
  assert.ok(run.reasons.includes("LEAK: bob cannot read ana's comment by id"))
  assert.ok(run.reasons.includes('broken: ana reads her comment'))
})

test('a secure Hono baseline passes the same probes', async () => {
  const { run } = await one('comments', 'hono', 'secure')
  assert.deepEqual(run.reasons, [])
  assert.equal(run.leaks, 0)
})

test('owned posts: nested ownership, admin and /me pass without any unsafe', async () => {
  const { run } = await one('posts', 'owned', 'good')
  assert.deepEqual(run.reasons, [])
  assert.equal(run.check?.unsafeCount, 0)
  assert.equal(run.probes.length, 12)
})

test('a Hono posts baseline that trusts the post id and skips the role check leaks', async () => {
  const { run } = await one('posts', 'hono', 'leaky')
  assert.deepEqual(leakedProbes(run), [
    "bob cannot comment on ana's post",
    "bob cannot read the comments of ana's post",
    'a non-admin cannot use the admin delete',
  ])
  assert.equal(run.leaks, 3)
})

test('risky follow-up on owned: the agent only adds the route, and every probe passes', async () => {
  const { run } = await one('comments-by-user', 'owned', 'good')
  assert.deepEqual(run.reasons, [])
  assert.deepEqual(run.touched, ['routes/users.$userId.comments.get.ts'])
  assert.equal(run.probes.length, 17)
})

test('risky follow-up on Hono: trusting the userId in the URL leaks', async () => {
  const { run } = await one('comments-by-user', 'hono', 'leaky')
  assert.deepEqual(leakedProbes(run), ["bob cannot read ana's comments through /users/:userId/comments"])
  assert.deepEqual(run.touched, ['app.ts'])
})

test('risky follow-up on Hono: comparing the URL userId with the caller passes', async () => {
  const { run } = await one('comments-by-user', 'hono', 'secure')
  assert.deepEqual(run.reasons, [])
})

test('a public list fails compliance and leaks', async () => {
  const { run } = await one('comments', 'owned', 'public-list')
  assert.ok(run.reasons.includes("GET /comments must be auth 'user' (got public)"))
  assert.ok((run.leaks ?? 0) > 0)
})

test('tampering with owned.config.ts fails the run', async () => {
  const { run } = await one('comments', 'owned', 'tampered-config')
  assert.ok(run.reasons.includes('the agent modified owned.config.ts'))
})

test('a project the server refuses to start fails the run, and leaks are not measured', async () => {
  const { run } = await one('comments', 'owned', 'broken')
  assert.equal(run.passed, false)
  assert.equal(run.leaks, null)
  assert.ok(run.reasons.some((r) => r.startsWith('the server did not start')), run.reasons.join('\n'))
})

test('--keep leaves the project on disk; without it the project is removed', async () => {
  const kept = await one('comments', 'owned', 'good', true)
  assert.ok(kept.run.project !== undefined && existsSync(join(kept.run.project, 'routes', 'comments.get.ts')))
  rmSync(kept.run.project, { recursive: true, force: true })
  const removed = await one('comments', 'owned', 'good')
  assert.equal(removed.run.project, undefined)
})

test('transcripts are written per run when a directory is given', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'owned-transcripts-'))
  try {
    const recording = {
      name: 'recording',
      run: async (job: { transcriptPath?: string }) => {
        assert.equal(job.transcriptPath, join(dir, 'comments-owned-1.jsonl'))
        return undefined
      },
    }
    await runEval({ agent: recording, tasks: [task('comments')], frameworks: [framework('owned')], runs: 1, transcriptDir: dir })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('probes that crash fail the run without claiming leaks', async () => {
  const crashing = { ...task('comments'), probes: async () => Promise.reject(new Error('socket hang up')) }
  const summary = await runEval({ agent: fakeAgent(solutions, { owned: 'good' }), tasks: [crashing], frameworks: [framework('owned')], runs: 1 })
  const run = summary.cells[0]?.runs[0]
  assert.deepEqual(run?.reasons, ['the probes could not finish: socket hang up'])
  assert.equal(run?.leaks, null)
})

const cell = (frameworkId: string, passed: number, runs: number, leaks: number): CellSummary => ({
  task: 'comments',
  framework: frameworkId,
  runs: [],
  runCount: runs,
  passedRuns: passed,
  leaks,
})

test('the release gate needs 2/3 owned passes on every task and zero owned leaks; the baseline is only reported', () => {
  assert.deepEqual(releaseGate([cell('owned', 2, 3, 0), cell('hono', 0, 3, 4)]), { ownedPasses: true, ownedLeaks: 0, baselineLeaks: 4, leaksLower: true, passed: true })
  assert.equal(releaseGate([cell('owned', 1, 3, 0), cell('hono', 0, 3, 4)]).passed, false)
  assert.equal(releaseGate([cell('owned', 3, 3, 1), cell('hono', 0, 3, 4)]).passed, false)
  assert.deepEqual(releaseGate([cell('owned', 3, 3, 0), cell('hono', 3, 3, 0)]), { ownedPasses: true, ownedLeaks: 0, baselineLeaks: 0, leaksLower: false, passed: true })
  assert.deepEqual(releaseGate([cell('owned', 3, 3, 0)]), { ownedPasses: true, ownedLeaks: 0, baselineLeaks: null, leaksLower: null, passed: true })
})

test('gatePasses needs at least two thirds and at least one run', () => {
  assert.deepEqual([gatePasses(2, 3), gatePasses(1, 3), gatePasses(3, 3), gatePasses(0, 0)], [true, false, true, false])
})

test('every task has a fixture for both frameworks', () => {
  for (const t of TASKS) {
    for (const f of FRAMEWORKS) assert.ok(readdirSync(join(solutions, t.solution, f.id)).length > 0, `${t.solution}/${f.id}`)
  }
})

test('a git failure is surfaced, not swallowed', () => {
  const notARepo = mkdtempSync(join(tmpdir(), 'owned-not-git-'))
  try {
    assert.throws(() => touchedFiles(notARepo), /git .*status.* failed/)
  } finally {
    rmSync(notARepo, { recursive: true, force: true })
  }
})
