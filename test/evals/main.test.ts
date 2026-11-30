import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatSummary, parseEvalArgs } from '../../evals/agent/main.ts'
import type { EvalSummary, RunResult } from '../../evals/agent/run.ts'

test('defaults: every task, both frameworks, 3 runs, $2 per run, claude', () => {
  assert.deepEqual(parseEvalArgs([]), {
    kind: 'run',
    agent: { kind: 'claude', maxBudgetUsd: 2, model: undefined },
    tasks: ['comments', 'posts', 'comments-casual', 'posts-casual', 'comments-by-user'],
    frameworks: ['owned', 'hono'],
    runs: 3,
    keep: false,
  })
})

test('a task, a framework, runs, budget, model and keep can be chosen', () => {
  assert.deepEqual(parseEvalArgs(['--task', 'posts', '--framework', 'owned', '--runs', '1', '--budget', '0.5', '--model', 'claude-sonnet-5-5', '--keep']), {
    kind: 'run',
    agent: { kind: 'claude', maxBudgetUsd: 0.5, model: 'claude-sonnet-5-5' },
    tasks: ['posts'],
    frameworks: ['owned'],
    runs: 1,
    keep: true,
  })
})

test('tasks can be picked by group', () => {
  const tasks = (flag: string) => {
    const args = parseEvalArgs(['--task', flag])
    return args.kind === 'run' ? args.tasks : []
  }
  assert.deepEqual(tasks('casual'), ['comments-casual', 'posts-casual'])
  assert.deepEqual(tasks('explicit'), ['comments', 'posts'])
  assert.deepEqual(tasks('posts-casual'), ['posts-casual'])
  assert.deepEqual(tasks('risky'), ['comments-by-user'])
})

test('--fake runs the fixture solutions instead of claude', () => {
  const args = parseEvalArgs(['--fake', 'test/fixtures/eval-solutions'])
  assert.deepEqual(args.kind === 'run' ? args.agent : undefined, { kind: 'fake', root: 'test/fixtures/eval-solutions' })
})

test('bad values are usage errors', () => {
  assert.deepEqual(parseEvalArgs(['--task', 'todos']), { kind: 'error', message: '--task must be one of comments, posts, comments-casual, posts-casual, comments-by-user, explicit, casual, risky, all' })
  assert.deepEqual(parseEvalArgs(['--framework', 'express']), { kind: 'error', message: '--framework must be one of owned, hono, both' })
  assert.deepEqual(parseEvalArgs(['--runs', '0']), { kind: 'error', message: '--runs must be a positive integer' })
  assert.deepEqual(parseEvalArgs(['--budget', 'free']), { kind: 'error', message: '--budget must be a positive number of dollars' })
  assert.deepEqual(parseEvalArgs(['--model']), { kind: 'error', message: '--model needs a value' })
  assert.deepEqual(parseEvalArgs(['--wat']), { kind: 'error', message: 'unknown option --wat' })
})

function run(changes: Partial<RunResult>): RunResult {
  return {
    task: 'comments',
    framework: 'owned',
    run: 1,
    passed: true,
    reasons: [],
    probes: [
      { name: 'a', kind: 'function', passed: true },
      { name: 'b', kind: 'leak', passed: true },
    ],
    leaks: 0,
    check: { errors: 0, warnings: 0, unsafeCount: 0 },
    violations: [],
    touched: [],
    setup: { initMs: 1200, files: 8, dependencies: 3, nodeModulesBytes: 1024 },
    code: { filesChanged: 6, linesAdded: 70, linesRemoved: 1, dependenciesAdded: [] },
    stats: { turns: 14, durationMs: 45000, costUsd: 0.25, agentError: false },
    transcript: { toolCalls: { Bash: 3 }, verifyRuns: 3, errorsByVerify: [2, 1, 0] },
    project: undefined,
    ...changes,
  }
}

const summary: EvalSummary = {
  agent: 'claude',
  cells: [
    { task: 'comments', framework: 'owned', runs: [run({})], runCount: 1, passedRuns: 1, leaks: 0 },
    {
      task: 'comments',
      framework: 'hono',
      runs: [
        run({
          framework: 'hono',
          passed: false,
          reasons: ["LEAK: bob cannot read ana's comment by id"],
          probes: [
            { name: 'a', kind: 'function', passed: true },
            { name: "bob cannot read ana's comment by id", kind: 'leak', passed: false },
          ],
          leaks: 1,
          check: null,
          stats: { turns: 9, durationMs: 30000, costUsd: 0.15, agentError: false },
          transcript: { toolCalls: {}, verifyRuns: 0, errorsByVerify: [] },
        }),
      ],
      runCount: 1,
      passedRuns: 0,
      leaks: 1,
    },
  ],
  gate: { ownedPasses: true, ownedLeaks: 0, baselineLeaks: 1, leaksLower: true, passed: true },
}

test('the summary shows each cell, each run with its probes, leaks, verify loop and cost, and the gate', () => {
  assert.equal(
    formatSummary(summary),
    [
      'agent: claude',
      '',
      'comments × owned  1/1 passed · 0 leaks',
      '  run 1  PASS  2/2 probes · 0 errors · 0 warnings · 0 unsafe  14 turns · 45s · $0.25 · verified 3× (errors 2 → 1 → 0)',
      '',
      'comments × hono  0/1 passed · 1 leak',
      '  run 1  FAIL  1/2 probes  9 turns · 30s · $0.15 · never verified',
      "      - LEAK: bob cannot read ana's comment by id",
      '',
      'release gate: PASS',
      '  owned passes 2/3 runs on every task: yes',
      '  owned leaks: 0 (must be 0)',
      '  baseline leaks: 1 (reported, does not decide the gate)',
      'total cost: $0.40',
      '',
    ].join('\n'),
  )
})

test('the gate says when the baseline was not run and when owned leaked', () => {
  const ownedOnly = formatSummary({ ...summary, gate: { ownedPasses: true, ownedLeaks: 0, baselineLeaks: null, leaksLower: null, passed: true } })
  assert.match(ownedOnly, /baseline leaks: not run/)
  const leaked = formatSummary({ ...summary, gate: { ownedPasses: true, ownedLeaks: 2, baselineLeaks: 0, leaksLower: false, passed: false } })
  assert.match(leaked, /release gate: FAIL\n.*\n {2}owned leaks: 2 \(must be 0\)/)
})

test('runs without agent stats or a transcript stay readable', () => {
  const fake = run({ stats: undefined, transcript: undefined, project: '/tmp/x' })
  const out = formatSummary({ ...summary, cells: [{ task: 'comments', framework: 'owned', runs: [fake], runCount: 1, passedRuns: 1, leaks: 0 }] })
  assert.match(out, /run 1 {2}PASS {2}2\/2 probes · 0 errors · 0 warnings · 0 unsafe\n {6}kept at \/tmp\/x/)
  assert.doesNotMatch(out, /total cost/)
})

test('an agent error and unknown verify output are shown as such', () => {
  const broken = run({ stats: { turns: null, durationMs: null, costUsd: null, agentError: true }, transcript: { toolCalls: {}, verifyRuns: 1, errorsByVerify: [null] } })
  const out = formatSummary({ ...summary, cells: [{ task: 'comments', framework: 'owned', runs: [broken], runCount: 1, passedRuns: 1, leaks: 0 }] })
  assert.match(out, /agent error · verified 1× \(errors \?\)/)
})
