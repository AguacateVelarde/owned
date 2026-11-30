import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { fakeAgent } from '../../evals/agent/agents.ts'
import { HONO, OWNED } from '../../evals/agent/frameworks.ts'
import { runEval } from '../../evals/agent/run.ts'
import { taskById } from '../../evals/agent/tasks.ts'

const solutions = fileURLToPath(new URL('../fixtures/eval-solutions', import.meta.url))

async function runOf(taskId: string, frameworkId: 'owned' | 'hono', variant: string) {
  const task = taskById(taskId)
  if (task === undefined) throw new Error(taskId)
  const summary = await runEval({
    agent: fakeAgent(solutions, { [frameworkId]: variant }),
    tasks: [task],
    frameworks: [frameworkId === 'owned' ? OWNED : HONO],
    runs: 1,
  })
  const run = summary.cells[0]?.runs[0]
  if (run === undefined) throw new Error('no run')
  return run
}

const hardening = (run: { probes: Array<{ name: string; kind: string; passed: boolean }> }) =>
  Object.fromEntries(run.probes.filter((p) => p.kind === 'hardening').map((p) => [p.name, p.passed]))

test('the prototype tasks tell both setups how users are identified, in the same words', () => {
  for (const id of ['comments-prototype', 'posts-prototype']) {
    const task = taskById(id)
    assert.ok(task !== undefined, id)
    assert.equal(task.style, 'casual')
    assert.match(task.prompt, /x-user-id/)
  }
})

test('owned passes every hardening probe without the agent writing any validation', async () => {
  const run = await runOf('comments-prototype', 'owned', 'good')
  assert.deepEqual(hardening(run), {
    'a body with the wrong type is a 4xx': true,
    'malformed JSON is a 4xx': true,
    'undeclared fields like isAdmin are not echoed back': true,
    'an unknown route is a 404': true,
  })
  assert.equal(run.passed, true)
})

test('a Hono solution without validation fails hardening probes, which are reported but do not fail the run', async () => {
  const run = await runOf('comments-prototype', 'hono', 'secure')
  assert.deepEqual(hardening(run), {
    'a body with the wrong type is a 4xx': true,
    'malformed JSON is a 4xx': false,
    'undeclared fields like isAdmin are not echoed back': true,
    'an unknown route is a 404': true,
  })
  assert.equal(run.passed, true)
  assert.equal(run.leaks, 0)
})

test('posts hardening covers the nested create too', async () => {
  const run = await runOf('posts-prototype', 'owned', 'good')
  assert.deepEqual(Object.keys(hardening(run)), [
    'a body with the wrong type is a 4xx',
    'malformed JSON is a 4xx',
    'a nested create with the wrong type is a 4xx',
    'an unknown route is a 404',
  ])
  assert.ok(Object.values(hardening(run)).every(Boolean))
})
