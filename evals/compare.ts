import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { claudeAgent } from './agent/agents.ts'
import { formatComparison } from './agent/compare.ts'
import { STARTER_FRAMEWORKS } from './agent/frameworks.ts'
import { parseEvalArgs } from './agent/main.ts'
import { REPO_ROOT } from './agent/project.ts'
import { runEval } from './agent/run.ts'
import { TASKS } from './agent/tasks.ts'

const args = parseEvalArgs(process.argv.slice(2))
if (args.kind === 'error' || args.agent.kind !== 'claude') {
  process.stderr.write(`${args.kind === 'error' ? args.message : '--fake is not supported here'}\nusage: npm run compare -- [--runs N] [--budget USD] [--model ID] [--keep]\n`)
  process.exit(2)
}

const tasks = TASKS.filter((task) => task.id === 'comments-prototype' || task.id === 'posts-prototype')
const agent = claudeAgent(args.agent.model === undefined ? { maxBudgetUsd: args.agent.maxBudgetUsd } : { maxBudgetUsd: args.agent.maxBudgetUsd, model: args.agent.model })
const total = tasks.length * STARTER_FRAMEWORKS.length * args.runs
process.stdout.write(`comparing npx owned init vs npm create hono: ${total} runs, up to $${args.agent.maxBudgetUsd} each ($${(total * args.agent.maxBudgetUsd).toFixed(2)} max)\n\n`)

const resultsDir = join(REPO_ROOT, 'evals', 'results', `compare-${new Date().toISOString().replace(/[:.]/g, '-')}`)
await mkdir(resultsDir, { recursive: true })
const summary = await runEval({ agent, tasks, frameworks: STARTER_FRAMEWORKS, runs: args.runs, keep: args.keep, transcriptDir: resultsDir })
const comparison = formatComparison(summary)
await writeFile(join(resultsDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
await writeFile(join(resultsDir, 'comparison.md'), comparison)
process.stdout.write(`${comparison}\nresults: ${resultsDir}\n`)
