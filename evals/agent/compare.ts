import type { ProbeKind } from './probes.ts'
import type { EvalSummary, RunResult } from './run.ts'

const LABELS: Record<string, { column: string; short: string }> = {
  'owned-npm': { column: 'owned (npx owned init)', short: 'owned' },
  'hono-starter': { column: 'Hono (npm create hono)', short: 'Hono' },
}

const DASH = '–'
const MB = 1024 * 1024

function label(framework: string): { column: string; short: string } {
  return LABELS[framework] ?? { column: framework, short: framework }
}

function mean(values: Array<number | null | undefined>): number | undefined {
  const known = values.filter((v): v is number => typeof v === 'number')
  return known.length === 0 ? undefined : known.reduce((a, b) => a + b, 0) / known.length
}

function shown(value: number | undefined, format: (n: number) => string): string {
  return value === undefined ? DASH : format(value)
}

function probeCount(runs: RunResult[], kind: ProbeKind): { passed: number; total: number } {
  const probes = runs.flatMap((r) => r.probes.filter((p) => p.kind === kind))
  return { passed: probes.filter((p) => p.passed).length, total: probes.length }
}

function ratio({ passed, total }: { passed: number; total: number }): string {
  return total === 0 ? DASH : `${passed}/${total} (${Math.round((passed / total) * 100)}%)`
}

type Row = [string, (runs: RunResult[]) => string]

const SECTIONS: Array<[string, Row[]]> = [
  [
    'Starting point',
    [
      ['init + install time', (runs) => shown(mean(runs.map((r) => r.setup.initMs)), (n) => `${(n / 1000).toFixed(1)} s`)],
      ['files after init', (runs) => shown(mean(runs.map((r) => r.setup.files)), (n) => String(Math.round(n)))],
      ['dependencies', (runs) => shown(mean(runs.map((r) => r.setup.dependencies)), (n) => String(Math.round(n)))],
      ['node_modules', (runs) => shown(mean(runs.map((r) => r.setup.nodeModulesBytes)), (n) => `${(n / MB).toFixed(1)} MB`)],
    ],
  ],
  [
    'Agent',
    [
      ['turns per run', (runs) => shown(mean(runs.map((r) => r.stats?.turns)), (n) => n.toFixed(1))],
      ['time per run', (runs) => shown(mean(runs.map((r) => r.stats?.durationMs)), (n) => `${Math.round(n / 1000)} s`)],
      ['cost per run', (runs) => shown(mean(runs.map((r) => r.stats?.costUsd)), (n) => `$${n.toFixed(2)}`)],
      ['verify runs per run', (runs) => shown(mean(runs.map((r) => r.transcript?.verifyRuns)), (n) => n.toFixed(1))],
    ],
  ],
  [
    'Code written',
    [
      ['files changed per run', (runs) => shown(mean(runs.map((r) => r.code.filesChanged)), (n) => n.toFixed(1))],
      ['lines added per run', (runs) => shown(mean(runs.map((r) => r.code.linesAdded)), (n) => n.toFixed(1))],
      [
        'dependencies added',
        (runs) => {
          const names = [...new Set(runs.flatMap((r) => r.code.dependenciesAdded))].sort()
          return names.length === 0 ? 'none' : names.join(', ')
        },
      ],
    ],
  ],
  [
    'Result',
    [
      ['runs passed', (runs) => `${runs.filter((r) => r.passed).length}/${runs.length}`],
      ['function probes passed', (runs) => ratio(probeCount(runs, 'function'))],
      ["leaks (one user reaching another's data)", (runs) => String(runs.reduce((sum, r) => sum + (r.leaks ?? 0), 0))],
      ['hardening probes passed', (runs) => ratio(probeCount(runs, 'hardening'))],
    ],
  ],
]

export function formatComparison(summary: EvalSummary): string {
  const frameworks = [...new Set(summary.cells.map((c) => c.framework))]
  const runsOf = (framework: string) => summary.cells.filter((c) => c.framework === framework).flatMap((c) => c.runs)
  const header = [`| | ${frameworks.map((f) => label(f).column).join(' | ')} |`, `|---|${frameworks.map(() => '---').join('|')}|`]
  const body = SECTIONS.flatMap(([title, rows]) => [
    `| **${title}** |${frameworks.map(() => ' ').join('|')}|`,
    ...rows.map(([name, value]) => `| ${name} | ${frameworks.map((f) => value(runsOf(f))).join(' | ')} |`),
  ])
  const perTask = summary.cells.map((c) => {
    const hardening = probeCount(c.runs, 'hardening')
    return `| ${c.task} | ${label(c.framework).short} | ${c.passedRuns}/${c.runCount} | ${c.leaks} | ${hardening.passed}/${hardening.total} |`
  })
  return [
    `# owned vs plain Hono, same prompts (agent: ${summary.agent})`,
    '',
    ...header,
    ...body,
    '',
    '## Per task',
    '',
    '| task | setup | runs passed | leaks | hardening |',
    '|---|---|---|---|---|',
    ...perTask,
    '',
  ].join('\n')
}
