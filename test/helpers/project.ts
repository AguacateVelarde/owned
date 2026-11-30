import { after } from 'node:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUTE_TEMPLATES } from '../../src/init/templates.ts'

export const repo = fileURLToPath(new URL('../..', import.meta.url))
export const bin = join(repo, 'bin', 'owned.ts')
const tmpRoot = join(repo, 'test', '.tmp')
mkdirSync(tmpRoot, { recursive: true })
const created: string[] = []
after(() => created.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

export function freshProject(prefix = 'init-'): string {
  const dir = mkdtempSync(join(tmpRoot, prefix))
  created.push(dir)
  return dir
}

function ownedEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra }
  delete env.OWNED_CHECK
  return env
}

export function owned(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: ownedEnv() })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

export function linkOwned(project: string) {
  mkdirSync(join(project, 'node_modules'), { recursive: true })
  symlinkSync(repo, join(project, 'node_modules', 'owned'), 'dir')
  symlinkSync(join(repo, 'node_modules', 'typescript'), join(project, 'node_modules', 'typescript'), 'dir')
  symlinkSync(join(repo, 'node_modules', '@types'), join(project, 'node_modules', '@types'), 'dir')
}

export function notesProject(prefix: string): string {
  const project = freshProject(prefix)
  owned(project, 'init')
  linkOwned(project)
  for (const template of ROUTE_TEMPLATES) writeFileSync(join(project, 'routes', template.file), template.content)
  return project
}

export interface Running {
  child: ChildProcess
  output: () => string
  waitFor: (pattern: RegExp, timeoutMs?: number) => Promise<RegExpMatchArray>
  exited: Promise<number | null>
  stop: () => Promise<void>
}

export function spawnOwned(cwd: string, args: string[], env: Record<string, string> = {}): Running {
  const child = spawn(process.execPath, [bin, ...args], { cwd, env: ownedEnv(env), stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const waiters = new Set<() => void>()
  const onData = (chunk: Buffer) => {
    output += chunk.toString()
    waiters.forEach((check) => check())
  }
  child.stdout?.on('data', onData)
  child.stderr?.on('data', onData)
  let closed = false
  const exited = new Promise<number | null>((resolve) =>
    child.on('close', (code) => {
      closed = true
      waiters.forEach((check) => check())
      resolve(code)
    }),
  )
  const waitFor = (pattern: RegExp, timeoutMs = 15000) =>
    new Promise<RegExpMatchArray>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(check)
        reject(new Error(`timed out waiting for ${pattern}; output so far:\n${output}`))
      }, timeoutMs)
      const check = () => {
        const match = output.match(pattern)
        if (match === null && !closed) return
        clearTimeout(timer)
        waiters.delete(check)
        if (match === null) reject(new Error(`exited before ${pattern}; output:\n${output}`))
        else resolve(match)
      }
      waiters.add(check)
      check()
    })
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    await exited
  }
  after(stop)
  return { child, output: () => output, waitFor, exited, stop }
}
