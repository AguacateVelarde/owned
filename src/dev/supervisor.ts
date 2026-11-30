import { spawn, type ChildProcess } from 'node:child_process'
import { watch, type FSWatcher } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const TYPECHECK_ENV = 'OWNED_TYPECHECK'

const BIN = fileURLToPath(new URL(`../../bin/owned${extname(fileURLToPath(import.meta.url))}`, import.meta.url))
const DEBOUNCE_MS = 150
const IGNORED_DIRS = ['node_modules/', '.git/']

export interface SupervisorIo {
  out: (text: string) => void
  err: (text: string) => void
}

export interface Supervisor {
  stop: () => Promise<void>
}

export function isWatchedFile(file: string): boolean {
  const normalized = file.split('\\').join('/')
  if (!normalized.endsWith('.ts')) return false
  if (normalized.split('/').some((segment) => segment.startsWith('.'))) return false
  return !IGNORED_DIRS.some((dir) => normalized.startsWith(dir) || normalized.includes(`/${dir}`))
}

function exitOf(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => child.once('exit', () => resolve()))
}

export function superviseDev(root: string, io: SupervisorIo): Supervisor {
  let child: ChildProcess | undefined
  let timer: NodeJS.Timeout | undefined
  let stopping = false
  let restarting: Promise<void> = Promise.resolve()

  const startServer = () => {
    const server = spawn(process.execPath, [BIN, 'start'], {
      cwd: root,
      env: { ...process.env, [TYPECHECK_ENV]: '1' },
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    server.on('exit', (code) => {
      if (server !== child || stopping) return
      child = undefined
      io.err(code === 0 || code === null ? 'server stopped; waiting for changes\n' : 'waiting for changes\n')
    })
    child = server
  }

  const stopServer = async () => {
    const running = child
    child = undefined
    if (running === undefined) return
    running.kill('SIGTERM')
    await exitOf(running)
  }

  const restart = (file: string) => {
    io.out(`↻ ${file} changed, restarting\n`)
    restarting = restarting.then(async () => {
      await stopServer()
      if (!stopping) startServer()
    })
  }

  const watcher: FSWatcher = watch(root, { recursive: true }, (_event, filename) => {
    if (filename === null || !isWatchedFile(filename)) return
    const file = filename.split('\\').join('/')
    clearTimeout(timer)
    timer = setTimeout(() => restart(file), DEBOUNCE_MS)
  })

  startServer()

  return {
    stop: async () => {
      stopping = true
      clearTimeout(timer)
      watcher.close()
      await restarting
      await stopServer()
    },
  }
}
