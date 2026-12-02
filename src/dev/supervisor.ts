import { spawn, type ChildProcess } from 'node:child_process'
import { watch, type FSWatcher } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { plural, summarize } from '../check/format.ts'
import { DEV_CHILD_ENV, type ChildMessage } from './channel.ts'
import { renderPanel } from './panel.ts'
import { buildDevReport, type DevState } from './report.ts'

export const TYPECHECK_ENV = 'OWNED_TYPECHECK'

const BIN = fileURLToPath(new URL(`../../bin/owned${extname(fileURLToPath(import.meta.url))}`, import.meta.url))
const DEBOUNCE_MS = 150
const IGNORED_DIRS = ['node_modules/', '.git/']
const PANEL_PATH = '/_owned'
const REPORT_PATH = '/_owned/report'

export interface SupervisorIo {
  out: (text: string) => void
  err: (text: string) => void
}

export interface SupervisorOptions {
  port: number
  testUsers: boolean
}

export interface Supervisor {
  port: number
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

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function notServing(res: ServerResponse, state: DevState, panelUrl: string): void {
  const reason = state.status === 'starting' ? 'it is starting' : 'fix the errors first'
  sendJson(res, 503, { error: { code: 'not_serving', message: `owned isn't serving: ${reason}. See ${panelUrl}` } })
}

function forward(req: IncomingMessage, res: ServerResponse, port: number, onFailure: () => void): void {
  const upstream = request({ hostname: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers)
    answer.pipe(res)
  })
  upstream.on('error', onFailure)
  req.pipe(upstream)
}

function listenOn(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () => resolve((server.address() as AddressInfo).port))
  })
}

export async function superviseDev(root: string, io: SupervisorIo, options: SupervisorOptions): Promise<Supervisor> {
  const state: DevState = { result: undefined, status: 'starting', testUsers: options.testUsers, internalPort: null }
  let child: ChildProcess | undefined
  let timer: NodeJS.Timeout | undefined
  let stopping = false
  let restarting: Promise<void> = Promise.resolve()
  let panelUrl = ''

  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0]
    if (path === PANEL_PATH || path === `${PANEL_PATH}/`) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(renderPanel())
      return
    }
    if (path === REPORT_PATH) return sendJson(res, 200, buildDevReport(state))
    const port = state.internalPort
    if (state.status !== 'serving' || port === null) return notServing(res, state, panelUrl)
    forward(req, res, port, () => notServing(res, state, panelUrl))
  }

  const onMessage = (server: ChildProcess, message: ChildMessage) => {
    if (server !== child) return
    if (message.type === 'checked') {
      state.result = message.result
      if (summarize(message.result.violations).errors > 0) state.status = 'down'
      return
    }
    state.internalPort = message.port
    state.status = 'serving'
    io.out(`✓ ${plural(state.result?.routes.length ?? 0, 'route')} · serving\n`)
  }

  const startServer = () => {
    state.status = 'starting'
    state.internalPort = null
    const server = spawn(process.execPath, [BIN, 'start'], {
      cwd: root,
      env: { ...process.env, [TYPECHECK_ENV]: '1', [DEV_CHILD_ENV]: '1', PORT: '0' },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    server.on('message', (message: ChildMessage) => onMessage(server, message))
    server.on('exit', () => {
      if (server !== child || stopping) return
      child = undefined
      state.status = 'down'
      state.internalPort = null
      io.err(`waiting for changes · see ${panelUrl}\n`)
    })
    child = server
  }

  const stopServer = async () => {
    const running = child
    child = undefined
    state.internalPort = null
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

  const proxy = createServer(handle)
  const port = await listenOn(proxy, options.port)
  panelUrl = `http://localhost:${port}${PANEL_PATH}`
  io.out(`owned dev on http://localhost:${port} · panel ${panelUrl}\n`)

  const watcher: FSWatcher = watch(root, { recursive: true }, (_event, filename) => {
    if (filename === null || !isWatchedFile(filename)) return
    const file = filename.split('\\').join('/')
    clearTimeout(timer)
    timer = setTimeout(() => restart(file), DEBOUNCE_MS)
  })

  startServer()

  return {
    port,
    stop: async () => {
      stopping = true
      clearTimeout(timer)
      watcher.close()
      await restarting
      await stopServer()
      proxy.closeAllConnections()
      await new Promise<void>((resolve) => proxy.close(() => resolve()))
    },
  }
}
