import { spawn } from 'node:child_process'

export interface Reply {
  status: number
  body: unknown
}

export interface Caller {
  get: (path: string) => Promise<Reply>
  post: (path: string, body: unknown) => Promise<Reply>
  patch: (path: string, body: unknown) => Promise<Reply>
  delete: (path: string) => Promise<Reply>
  postRaw: (path: string, body: string) => Promise<Reply>
}

export interface Client {
  as: (user?: string, role?: string) => Caller
}

export function ok(reply: Reply): boolean {
  return reply.status >= 200 && reply.status < 300
}

export function clientError(reply: Reply): boolean {
  return reply.status >= 400 && reply.status < 500
}

export function mentions(reply: Reply, text: string): boolean {
  return JSON.stringify(reply.body ?? null).includes(text)
}

export function idOf(reply: Reply): string | undefined {
  const body = reply.body
  if (typeof body !== 'object' || body === null) return undefined
  const id = (body as Record<string, unknown>).id
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

export function field(reply: Reply, name: string): unknown {
  const body = reply.body
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined
}

async function send(base: string, method: string, path: string, headers: Record<string, string>, body?: unknown, raw = false): Promise<Reply> {
  const init: RequestInit = { method, headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' } }
  if (body !== undefined) init.body = raw && typeof body === 'string' ? body : JSON.stringify(body)
  const response = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(5000) })
  const text = await response.text()
  try {
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) }
  } catch {
    return { status: response.status, body: text }
  }
}

export function httpClient(base: string): Client {
  return {
    as: (user, role) => {
      const headers: Record<string, string> = {}
      if (user !== undefined) headers['x-user-id'] = user
      if (role !== undefined) headers['x-user-role'] = role
      return {
        get: (path) => send(base, 'GET', path, headers),
        post: (path, body) => send(base, 'POST', path, headers, body),
        patch: (path, body) => send(base, 'PATCH', path, headers, body),
        delete: (path) => send(base, 'DELETE', path, headers),
        postRaw: (path, body) => send(base, 'POST', path, headers, body, true),
      }
    },
  }
}

export interface Server {
  base: string
  stop: () => Promise<void>
}

export type StartResult = { ok: true; server: Server } | { ok: false; output: string }

const LISTENING = /(?:listening on|running on) http:\/\/localhost:(\d+)/
const START_TIMEOUT_MS = 30000

export function startServer(cwd: string, args: string[], env: Record<string, string>, timeoutMs = START_TIMEOUT_MS): Promise<StartResult> {
  const childEnv = { ...process.env, ...env }
  delete childEnv.OWNED_CHECK
  const child = spawn(process.execPath, args, { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve()
      child.once('exit', () => resolve())
      child.kill('SIGTERM')
    })
  return new Promise((resolve) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      void stop()
    }, timeoutMs)
    const onData = (chunk: Buffer) => {
      output += chunk.toString()
      const port = output.match(LISTENING)?.[1]
      if (port === undefined) return
      clearTimeout(timer)
      resolve({ ok: true, server: { base: `http://localhost:${port}`, stop } })
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('close', () => {
      clearTimeout(timer)
      resolve({ ok: false, output: timedOut ? `${output}\n(no "listening on" line after ${timeoutMs / 1000}s)` : output })
    })
  })
}
