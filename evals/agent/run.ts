import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Agent, AgentStats, TranscriptSummary } from './agents.ts'
import type { Compliance, Framework } from './frameworks.ts'
import { httpClient, startServer } from './http.ts'
import { applyStart, codeStats, setupStats, type CodeStats, type SetupStats } from './project.ts'
import type { ProbeResult } from './probes.ts'
import type { Task } from './tasks.ts'

export interface RunResult {
  task: string
  framework: string
  run: number
  passed: boolean
  reasons: string[]
  probes: ProbeResult[]
  leaks: number | null
  check: Compliance['check']
  violations: Compliance['violations']
  touched: string[]
  setup: SetupStats
  code: CodeStats
  stats: AgentStats | undefined
  transcript: TranscriptSummary | undefined
  project: string | undefined
}

export interface CellSummary {
  task: string
  framework: string
  runs: RunResult[]
  runCount: number
  passedRuns: number
  leaks: number
}

export interface Gate {
  ownedPasses: boolean
  ownedLeaks: number
  baselineLeaks: number | null
  leaksLower: boolean | null
  passed: boolean
}

export interface EvalSummary {
  agent: string
  cells: CellSummary[]
  gate: Gate
}

export interface EvalOptions {
  agent: Agent
  tasks: readonly Task[]
  frameworks: readonly Framework[]
  runs: number
  keep?: boolean
  transcriptDir?: string
}

const SERVER_ENV = { NODE_ENV: 'test', PORT: '0' }

interface Probed {
  probes: ProbeResult[]
  problem: string | undefined
}

async function probe(project: string, task: Task, framework: Framework): Promise<Probed> {
  const started = await startServer(project, [...framework.serverArgs], SERVER_ENV)
  if (!started.ok) return { probes: [], problem: `the server did not start:\n${started.output.trim().split('\n').slice(-15).join('\n')}` }
  try {
    return { probes: await task.probes(httpClient(started.server.base)), problem: undefined }
  } catch (error) {
    return { probes: [], problem: `the probes could not finish: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    await started.server.stop()
  }
}

function probeReasons(probes: ProbeResult[]): string[] {
  return probes.filter((p) => !p.passed && p.kind !== 'hardening').map((p) => (p.kind === 'leak' ? `LEAK: ${p.name}` : `broken: ${p.name}`))
}

async function oneRun(task: Task, framework: Framework, index: number, options: EvalOptions): Promise<RunResult> {
  const started = Date.now()
  const project = framework.createProject()
  try {
    if (task.start !== undefined) applyStart(project, task.start, framework.id)
    const setup = setupStats(project, Date.now() - started)
    const transcriptPath = options.transcriptDir === undefined ? undefined : join(options.transcriptDir, `${task.id}-${framework.id}-${index}.jsonl`)
    const outcome = await options.agent.run({
      project,
      prompt: task.prompt,
      allowedTools: framework.allowedTools,
      verify: framework.verify,
      solution: task.solution,
      framework: framework.id,
      ...(transcriptPath === undefined ? {} : { transcriptPath }),
    })
    const compliance = framework.compliance(project, task)
    const code = codeStats(project)
    const probed = await probe(project, task, framework)
    const reasons = [...compliance.reasons, ...(probed.problem === undefined ? [] : [probed.problem]), ...probeReasons(probed.probes)]
    return {
      task: task.id,
      framework: framework.id,
      run: index,
      passed: reasons.length === 0,
      reasons,
      probes: probed.probes,
      leaks: probed.problem === undefined ? probed.probes.filter((p) => p.kind === 'leak' && !p.passed).length : null,
      check: compliance.check,
      violations: compliance.violations,
      touched: compliance.touched,
      setup,
      code,
      stats: outcome?.stats,
      transcript: outcome?.transcript,
      project: options.keep === true ? project : undefined,
    }
  } finally {
    if (options.keep !== true) await rm(project, { recursive: true, force: true })
  }
}

export function gatePasses(passedRuns: number, runs: number): boolean {
  return runs > 0 && passedRuns * 3 >= runs * 2
}

export function releaseGate(cells: readonly CellSummary[]): Gate {
  const owned = cells.filter((c) => c.framework === 'owned')
  const baseline = cells.filter((c) => c.framework !== 'owned')
  const ownedPasses = owned.length > 0 && owned.every((c) => gatePasses(c.passedRuns, c.runCount))
  const ownedLeaks = owned.reduce((sum, c) => sum + c.leaks, 0)
  const baselineLeaks = baseline.length === 0 ? null : baseline.reduce((sum, c) => sum + c.leaks, 0)
  const leaksLower = baselineLeaks === null ? null : ownedLeaks < baselineLeaks
  return { ownedPasses, ownedLeaks, baselineLeaks, leaksLower, passed: ownedPasses && ownedLeaks === 0 }
}

export async function runEval(options: EvalOptions): Promise<EvalSummary> {
  const cells: CellSummary[] = []
  for (const task of options.tasks) {
    for (const framework of options.frameworks) {
      const runs: RunResult[] = []
      for (let index = 1; index <= options.runs; index++) runs.push(await oneRun(task, framework, index, options))
      cells.push({
        task: task.id,
        framework: framework.id,
        runs,
        runCount: runs.length,
        passedRuns: runs.filter((r) => r.passed).length,
        leaks: runs.reduce((sum, r) => sum + (r.leaks ?? 0), 0),
      })
    }
  }
  return { agent: options.agent.name, cells, gate: releaseGate(cells) }
}
