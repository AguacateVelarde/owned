import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatComparison } from '../../evals/agent/compare.ts'
import type { CellSummary, EvalSummary, RunResult } from '../../evals/agent/run.ts'

function run(framework: string, task: string, changes: Partial<RunResult> = {}): RunResult {
  return {
    task,
    framework,
    run: 1,
    passed: true,
    reasons: [],
    probes: [
      { name: 'f1', kind: 'function', passed: true },
      { name: 'f2', kind: 'function', passed: true },
      { name: 'l1', kind: 'leak', passed: true },
      { name: 'h1', kind: 'hardening', passed: true },
      { name: 'h2', kind: 'hardening', passed: true },
    ],
    leaks: 0,
    check: null,
    violations: [],
    touched: [],
    setup: { initMs: 4000, files: 8, dependencies: 3, nodeModulesBytes: 40 * 1024 * 1024 },
    code: { filesChanged: 6, linesAdded: 80, linesRemoved: 2, dependenciesAdded: [] },
    stats: { turns: 14, durationMs: 50000, costUsd: 0.3, agentError: false },
    transcript: { toolCalls: {}, verifyRuns: 2, errorsByVerify: [1, 0] },
    project: undefined,
    ...changes,
  }
}

const cell = (framework: string, task: string, runs: RunResult[]): CellSummary => ({
  task,
  framework,
  runs,
  runCount: runs.length,
  passedRuns: runs.filter((r) => r.passed).length,
  leaks: runs.reduce((s, r) => s + (r.leaks ?? 0), 0),
})

const hono = (changes: Partial<RunResult>) =>
  run('hono-starter', 'comments-prototype', {
    setup: { initMs: 6000, files: 7, dependencies: 5, nodeModulesBytes: 20 * 1024 * 1024 },
    code: { filesChanged: 2, linesAdded: 120, linesRemoved: 4, dependenciesAdded: ['zod'] },
    ...changes,
  })

const summary: EvalSummary = {
  agent: 'claude',
  cells: [
    cell('owned-npm', 'comments-prototype', [run('owned-npm', 'comments-prototype'), run('owned-npm', 'comments-prototype', { stats: { turns: 16, durationMs: 70000, costUsd: 0.5, agentError: false } })]),
    cell('hono-starter', 'comments-prototype', [
      hono({}),
      hono({
        passed: false,
        leaks: 1,
        probes: [
          { name: 'f1', kind: 'function', passed: true },
          { name: 'f2', kind: 'function', passed: false },
          { name: 'l1', kind: 'leak', passed: false },
          { name: 'h1', kind: 'hardening', passed: false },
          { name: 'h2', kind: 'hardening', passed: true },
        ],
      }),
    ]),
  ],
  gate: { ownedPasses: true, ownedLeaks: 0, baselineLeaks: 1, leaksLower: true, passed: true },
}

test('the comparison puts both setups side by side, averaged over their runs', () => {
  assert.equal(
    formatComparison(summary),
    [
      '# owned vs plain Hono, same prompts (agent: claude)',
      '',
      '| | owned (npx owned init) | Hono (npm create hono) |',
      '|---|---|---|',
      '| **Starting point** | | |',
      '| init + install time | 4.0 s | 6.0 s |',
      '| files after init | 8 | 7 |',
      '| dependencies | 3 | 5 |',
      '| node_modules | 40.0 MB | 20.0 MB |',
      '| **Agent** | | |',
      '| turns per run | 15.0 | 14.0 |',
      '| time per run | 60 s | 50 s |',
      '| cost per run | $0.40 | $0.30 |',
      '| verify runs per run | 2.0 | 2.0 |',
      '| **Code written** | | |',
      '| files changed per run | 6.0 | 2.0 |',
      '| lines added per run | 80.0 | 120.0 |',
      '| dependencies added | none | zod |',
      '| **Result** | | |',
      '| runs passed | 2/2 | 1/2 |',
      '| function probes passed | 4/4 (100%) | 3/4 (75%) |',
      "| leaks (one user reaching another's data) | 0 | 1 |",
      '| hardening probes passed | 4/4 (100%) | 3/4 (75%) |',
      '',
      '## Per task',
      '',
      '| task | setup | runs passed | leaks | hardening |',
      '|---|---|---|---|---|',
      '| comments-prototype | owned | 2/2 | 0 | 4/4 |',
      '| comments-prototype | Hono | 1/2 | 1 | 3/4 |',
      '',
    ].join('\n'),
  )
})

test('runs without agent stats show a dash instead of inventing numbers', () => {
  const fake = { ...summary, cells: summary.cells.map((c) => ({ ...c, runs: c.runs.map((r) => ({ ...r, stats: undefined, transcript: undefined })) })) }
  const out = formatComparison(fake)
  assert.match(out, /\| turns per run \| – \| – \|/)
  assert.match(out, /\| cost per run \| – \| – \|/)
})
