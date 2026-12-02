import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { formatAudit } from './audit/format.ts'
import { formatHuman, formatJson, plural, summarize, type CheckResult } from './check/format.ts'
import { runCheck, type CheckOptions, type CheckOutcome } from './check/run.ts'
import { devChannel } from './dev/channel.ts'
import { superviseDev, TYPECHECK_ENV } from './dev/supervisor.ts'
import { createApp } from './runtime/app.ts'
import { loadConfig } from './runtime/config.ts'
import { listen } from './runtime/server.ts'
import { projectFiles } from './init/templates.ts'
import { writeProject, type WriteResult } from './init/write.ts'

export interface Io {
  cwd: string
  out: (text: string) => void
  err: (text: string) => void
}

export const USAGE = 'usage: owned init\n       owned check [--json]\n       owned audit\n       owned dev\n       owned start'

type Command = { kind: 'check'; json: boolean } | { kind: 'init' } | { kind: 'audit' } | { kind: 'start' } | { kind: 'dev' } | { kind: 'usage-error'; message: string }

const EXIT_OK = 0
const EXIT_VIOLATIONS = 1
const EXIT_USAGE = 2

function usageError(message: string): Command {
  return { kind: 'usage-error', message: `${message}\n${USAGE}` }
}

export function parseArgs(args: string[]): Command {
  const [command, ...flags] = args
  if (command === undefined) return { kind: 'usage-error', message: USAGE }
  if (command === 'init' || command === 'audit' || command === 'start' || command === 'dev') {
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
  return `${lines.join('\n')}\n\nnext:\n  npm install\n  npx owned check\n  NODE_ENV=test npx owned dev\n`
}

async function init(io: Io): Promise<number> {
  const result = await writeProject(io.cwd, projectFiles(basename(io.cwd), ownedVersion()))
  io.out(formatInit(result))
  return EXIT_OK
}

async function analyzeProject(io: Io, options?: CheckOptions): Promise<Extract<CheckOutcome, { kind: 'checked' }> | undefined> {
  const outcome = await runCheck(io.cwd, options)
  if (outcome.kind === 'checked') return outcome
  io.err(`no routes/ directory in ${io.cwd}; run owned from your project root\n`)
  return undefined
}

async function checkedProject(io: Io): Promise<CheckResult | undefined> {
  process.env.OWNED_CHECK = '1'
  return (await analyzeProject(io))?.result
}

async function check(io: Io, json: boolean): Promise<number> {
  const result = await checkedProject(io)
  if (result === undefined) return EXIT_USAGE
  const report = formatJson(result)
  io.out(json ? `${JSON.stringify(report, null, 2)}\n` : formatHuman(result))
  return report.ok ? EXIT_OK : EXIT_VIOLATIONS
}

async function audit(io: Io): Promise<number> {
  const result = await checkedProject(io)
  if (result === undefined) return EXIT_USAGE
  io.out(formatAudit(result))
  return EXIT_OK
}

const DEFAULT_PORT = 3000
const REFUSE_TO_START = "owned won't start until every error is fixed; run npx owned check for the fixes\n"

function portFrom(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return DEFAULT_PORT
  const port = Number(value)
  return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : undefined
}

async function start(io: Io, options: CheckOptions): Promise<number> {
  const port = portFrom(process.env.PORT)
  if (port === undefined) {
    io.err(`PORT must be a number from 0 to 65535; got ${process.env.PORT}\n`)
    return EXIT_USAGE
  }
  const checked = await analyzeProject(io, options)
  if (checked === undefined) return EXIT_USAGE
  const channel = devChannel()
  channel?.checked(checked.result)
  const counts = summarize(checked.result.violations)
  if (counts.errors > 0 || counts.warnings > 0) io.err(formatHuman(checked.result))
  if (counts.errors > 0) {
    io.err(REFUSE_TO_START)
    return EXIT_VIOLATIONS
  }
  const loaded = await loadConfig(io.cwd)
  if (!loaded.ok) {
    io.err(`${loaded.message}\n`)
    return EXIT_VIOLATIONS
  }
  const log = (message: string) => io.err(`${message}\n`)
  const app = createApp({ authenticate: loaded.config.authenticate, routes: checked.served, log })
  try {
    const server = await listen((request) => app.fetch(request), port, log)
    if (channel === undefined) io.out(`✓ ${plural(checked.served.length, 'route')} · listening on http://localhost:${server.port}\n`)
    else channel.listening(server.port)
    return EXIT_OK
  } catch (error) {
    io.err(`could not listen on port ${port}: ${error instanceof Error ? error.message : String(error)}; set PORT to a free port\n`)
    return EXIT_VIOLATIONS
  }
}

async function dev(io: Io): Promise<number> {
  const port = portFrom(process.env.PORT)
  if (port === undefined) {
    io.err(`PORT must be a number from 0 to 65535; got ${process.env.PORT}\n`)
    return EXIT_USAGE
  }
  if (!existsSync(join(io.cwd, 'routes'))) {
    io.err(`no routes/ directory in ${io.cwd}; run owned from your project root\n`)
    return EXIT_USAGE
  }
  try {
    const supervisor = await superviseDev(io.cwd, io, { port, testUsers: process.env.NODE_ENV === 'test' })
    const shutdown = () => {
      supervisor.stop().then(() => process.exit(EXIT_OK), () => process.exit(EXIT_VIOLATIONS))
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    return EXIT_OK
  } catch (error) {
    io.err(`could not listen on port ${port}: ${error instanceof Error ? error.message : String(error)}; set PORT to a free port\n`)
    return EXIT_VIOLATIONS
  }
}

export async function main(args: string[], io: Io): Promise<number> {
  const command = parseArgs(args)
  if (command.kind === 'usage-error') {
    io.err(`${command.message}\n`)
    return EXIT_USAGE
  }
  if (command.kind === 'init') return init(io)
  if (command.kind === 'audit') return audit(io)
  if (command.kind === 'start') return start(io, { typecheck: process.env[TYPECHECK_ENV] === '1' })
  if (command.kind === 'dev') return dev(io)
  return check(io, command.json)
}
