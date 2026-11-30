import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { formatAudit } from './audit/format.ts'
import { formatHuman, formatJson, type CheckResult } from './check/format.ts'
import { runCheck } from './check/run.ts'
import { projectFiles } from './init/templates.ts'
import { writeProject, type WriteResult } from './init/write.ts'

export interface Io {
  cwd: string
  out: (text: string) => void
  err: (text: string) => void
}

export const USAGE = 'usage: owned init\n       owned check [--json]\n       owned audit'

type Command = { kind: 'check'; json: boolean } | { kind: 'init' } | { kind: 'audit' } | { kind: 'usage-error'; message: string }

const EXIT_OK = 0
const EXIT_VIOLATIONS = 1
const EXIT_USAGE = 2

function usageError(message: string): Command {
  return { kind: 'usage-error', message: `${message}\n${USAGE}` }
}

export function parseArgs(args: string[]): Command {
  const [command, ...flags] = args
  if (command === undefined) return { kind: 'usage-error', message: USAGE }
  if (command === 'init' || command === 'audit') {
    const [extra] = flags
    return extra === undefined ? { kind: command } : usageError(`unknown option ${extra}`)
  }
  if (command !== 'check') return usageError(`unknown command ${command}`)
  const unknown = flags.find((flag) => flag !== '--json')
  if (unknown !== undefined) return usageError(`unknown option ${unknown}`)
  return { kind: 'check', json: flags.includes('--json') }
}

function ownedVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
  return manifest.version
}

function formatInit(result: WriteResult): string {
  const lines = [
    ...result.created.map((path) => `created ${path}`),
    ...result.skipped.map((path) => `skipped ${path} (already exists)`),
  ]
  return `${lines.join('\n')}\n\nnext:\n  npm install\n  npx owned check\n`
}

async function init(io: Io): Promise<number> {
  const result = await writeProject(io.cwd, projectFiles(basename(io.cwd), ownedVersion()))
  io.out(formatInit(result))
  return EXIT_OK
}

async function analyzeProject(io: Io): Promise<CheckResult | undefined> {
  process.env.OWNED_CHECK = '1'
  const outcome = await runCheck(io.cwd)
  if (outcome.kind === 'checked') return outcome.result
  io.err(`no routes/ directory in ${io.cwd}; run owned from your project root\n`)
  return undefined
}

async function check(io: Io, json: boolean): Promise<number> {
  const result = await analyzeProject(io)
  if (result === undefined) return EXIT_USAGE
  const report = formatJson(result)
  io.out(json ? `${JSON.stringify(report, null, 2)}\n` : formatHuman(result))
  return report.ok ? EXIT_OK : EXIT_VIOLATIONS
}

async function audit(io: Io): Promise<number> {
  const result = await analyzeProject(io)
  if (result === undefined) return EXIT_USAGE
  io.out(formatAudit(result))
  return EXIT_OK
}

export async function main(args: string[], io: Io): Promise<number> {
  const command = parseArgs(args)
  if (command.kind === 'usage-error') {
    io.err(`${command.message}\n`)
    return EXIT_USAGE
  }
  if (command.kind === 'init') return init(io)
  if (command.kind === 'audit') return audit(io)
  return check(io, command.json)
}
