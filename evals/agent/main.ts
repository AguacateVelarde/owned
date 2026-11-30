import type { AgentStats, TranscriptSummary } from './agents.ts'
import type { CellSummary, EvalSummary, Gate, RunResult } from './run.ts'

export type AgentChoice = { kind: 'claude'; maxBudgetUsd: number; model: string | undefined } | { kind: 'fake'; root: string }

export type EvalArgs =
  | { kind: 'run'; agent: AgentChoice; tasks: string[]; frameworks: string[]; runs: number; keep: boolean }
  | { kind: 'error'; message: string }

const TASK_CHOICES: Record<string, string[]> = {
  comments: ['comments'],
  posts: ['posts'],
  'comments-casual': ['comments-casual'],
  'posts-casual': ['posts-casual'],
  'comments-by-user': ['comments-by-user'],
  explicit: ['comments', 'posts'],
  casual: ['comments-casual', 'posts-casual'],
  risky: ['comments-by-user'],
  all: ['comments', 'posts', 'comments-casual', 'posts-casual', 'comments-by-user'],
}
const FRAMEWORK_CHOICES: Record<string, string[]> = { owned: ['owned'], hono: ['hono'], both: ['owned', 'hono'] }

interface Collected {
  tasks: string[]
  frameworks: string[]
  runs: number
  maxBudgetUsd: number
  model: string | undefined
  fake: string | undefined
  keep: boolean
}

function positiveInteger(value: string | undefined): number | undefined {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

function positiveNumber(value: string | undefined): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

function choice(flag: string, choices: Record<string, string[]>, value: string | undefined): string[] | string {
  const picked = value === undefined ? undefined : choices[value]
  return picked ?? `${flag} must be one of ${Object.keys(choices).join(', ')}`
}

function applyOption(flag: string, value: string | undefined, into: Collected): string | undefined {
  if (flag === '--task' || flag === '--framework') {
    const picked = choice(flag, flag === '--task' ? TASK_CHOICES : FRAMEWORK_CHOICES, value)
    if (typeof picked === 'string') return picked
    if (flag === '--task') into.tasks = picked
    else into.frameworks = picked
  } else if (flag === '--runs') {
    const runs = positiveInteger(value)
    if (runs === undefined) return '--runs must be a positive integer'
    into.runs = runs
  } else if (flag === '--budget') {
    const budget = positiveNumber(value)
    if (budget === undefined) return '--budget must be a positive number of dollars'
    into.maxBudgetUsd = budget
  } else if (flag === '--model' || flag === '--fake') {
    if (value === undefined) return `${flag} needs a value`
    if (flag === '--model') into.model = value
    else into.fake = value
  } else {
    return `unknown option ${flag}`
  }
  return undefined
}

export function parseEvalArgs(args: string[]): EvalArgs {
  const collected: Collected = {
    tasks: ['comments', 'posts', 'comments-casual', 'posts-casual', 'comments-by-user'],
    frameworks: ['owned', 'hono'],
    runs: 3,
    maxBudgetUsd: 2,
    model: undefined,
    fake: undefined,
    keep: false,
  }
  for (let i = 0; i < args.length; i++) {
    const flag = args[i] ?? ''
    if (flag === '--keep') {
      collected.keep = true
      continue
    }
    const problem = applyOption(flag, args[i + 1], collected)
    if (problem !== undefined) return { kind: 'error', message: problem }
    i++
  }
  const agent: AgentChoice =
    collected.fake === undefined
      ? { kind: 'claude', maxBudgetUsd: collected.maxBudgetUsd, model: collected.model }
      : { kind: 'fake', root: collected.fake }
  return { kind: 'run', agent, tasks: collected.tasks, frameworks: collected.frameworks, runs: collected.runs, keep: collected.keep }
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function formatStats(stats: AgentStats | undefined): string[] {
  if (stats === undefined) return []
  if (stats.agentError) return ['agent error']
  const seconds = stats.durationMs === null ? '?' : String(Math.round(stats.durationMs / 1000))
  const cost = stats.costUsd === null ? '?' : stats.costUsd.toFixed(2)
  return [`${stats.turns ?? '?'} turns`, `${seconds}s`, `$${cost}`]
}

function formatVerify(transcript: TranscriptSummary | undefined): string[] {
  if (transcript === undefined) return []
  if (transcript.verifyRuns === 0) return ['never verified']
  const errors = transcript.errorsByVerify.map((e) => (e === null ? '?' : String(e))).join(' → ')
  return [`verified ${transcript.verifyRuns}× (errors ${errors})`]
}

function formatRun(run: RunResult): string {
  const passedProbes = run.probes.filter((p) => p.passed).length
  const checkCounts = run.check === null ? [] : [plural(run.check.errors, 'error'), plural(run.check.warnings, 'warning'), `${run.check.unsafeCount} unsafe`]
  const evidence = [`${passedProbes}/${run.probes.length} probes`, ...checkCounts].join(' · ')
  const agent = [...formatStats(run.stats), ...formatVerify(run.transcript)].join(' · ')
  const head = [`  run ${run.run}`, run.passed ? 'PASS' : 'FAIL', evidence, agent].filter((p) => p !== '').join('  ')
  const reasons = run.reasons.map((reason) => `      - ${reason.split('\n').join('\n        ')}`)
  const kept = run.project === undefined ? [] : [`      kept at ${run.project}`]
  return [head, ...reasons, ...kept].join('\n')
}

function formatCell(cell: CellSummary): string {
  const head = `${cell.task} × ${cell.framework}  ${cell.passedRuns}/${cell.runCount} passed · ${plural(cell.leaks, 'leak')}`
  return [head, ...cell.runs.map(formatRun)].join('\n')
}

function formatGate(gate: Gate): string[] {
  const baseline = gate.baselineLeaks === null ? 'not run' : `${gate.baselineLeaks} (reported, does not decide the gate)`
  return [
    `release gate: ${gate.passed ? 'PASS' : 'FAIL'}`,
    `  owned passes 2/3 runs on every task: ${gate.ownedPasses ? 'yes' : 'no'}`,
    `  owned leaks: ${gate.ownedLeaks} (must be 0)`,
    `  baseline leaks: ${baseline}`,
  ]
}

export function formatSummary(summary: EvalSummary): string {
  const costs = summary.cells.flatMap((c) => c.runs.map((r) => r.stats?.costUsd)).filter((c): c is number => typeof c === 'number')
  const total = costs.length === 0 ? [] : [`total cost: $${costs.reduce((a, b) => a + b, 0).toFixed(2)}`]
  const cells = summary.cells.flatMap((cell) => [formatCell(cell), ''])
  return [`agent: ${summary.agent}`, '', ...cells, ...formatGate(summary.gate), ...total].join('\n') + '\n'
}
