import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { claudeAgent, fakeAgent } from './agent/agents.ts'
import { FRAMEWORKS } from './agent/frameworks.ts'
import { formatSummary, parseEvalArgs } from './agent/main.ts'
import { REPO_ROOT } from './agent/project.ts'
import { runEval } from './agent/run.ts'
import { TASKS } from './agent/tasks.ts'

const args = parseEvalArgs(process.argv.slice(2))

if (args.kind === 'error') {
  process.stderr.write(
    `${args.message}\nusage: npm run eval -- [--task comments|posts|comments-casual|posts-casual|comments-by-user|explicit|casual|risky|all] [--framework owned|hono|both] [--runs N] [--budget USD] [--model ID] [--keep] [--fake DIR]\n`,
  )
  process.exit(2)
}

const tasks = TASKS.filter((task) => args.tasks.includes(task.id))
const frameworks = FRAMEWORKS.filter((framework) => args.frameworks.includes(framework.id))
const agent =
  args.agent.kind === 'claude'
    ? claudeAgent(args.agent.model === undefined ? { maxBudgetUsd: args.agent.maxBudgetUsd } : { maxBudgetUsd: args.agent.maxBudgetUsd, model: args.agent.model })
    : fakeAgent(resolve(args.agent.root), { owned: 'good', hono: 'leaky' })

const totalRuns = tasks.length * frameworks.length * args.runs
if (args.agent.kind === 'claude') {
  const ceiling = (totalRuns * args.agent.maxBudgetUsd).toFixed(2)
  process.stdout.write(`running ${agent.name} ${totalRuns === 1 ? '1 time' : `${totalRuns} times`} in fresh projects, up to $${args.agent.maxBudgetUsd} per run ($${ceiling} max)\n\n`)
}

const resultsDir = join(REPO_ROOT, 'evals', 'results', new Date().toISOString().replace(/[:.]/g, '-'))
await mkdir(resultsDir, { recursive: true })
const summary = await runEval({ agent, tasks, frameworks, runs: args.runs, keep: args.keep, transcriptDir: resultsDir })
await writeFile(join(resultsDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)

process.stdout.write(formatSummary(summary))
process.stdout.write(`results: ${resultsDir}\n`)
process.exitCode = summary.gate.passed ? 0 : 1
