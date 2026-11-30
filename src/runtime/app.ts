import { Hono, type Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ZodType } from 'zod'
import type { RouteAnalysis } from '../contract/analyze.ts'
import type { Contract } from '../contract/contract.ts'
import type { AuthUser } from '../define.ts'
import type { Method, RouteShape } from '../types.ts'
import { HttpError, InternalError, isClientError, type FieldErrors } from './errors.ts'

export interface ServedRoute {
  method: Method
  path: string
  shape: RouteShape
  contract: Contract
}

export interface AppOptions {
  authenticate: (c: Context) => unknown
  routes: ServedRoute[]
  log: (message: string) => void
}

type Part = 'params' | 'query' | 'body'

const PARTS: readonly Part[] = ['params', 'query', 'body']

export function servedRoute(analysis: RouteAnalysis): ServedRoute | undefined {
  const { route, shape, contract } = analysis
  if (route === undefined || shape === undefined || contract === undefined) return undefined
  return { method: route.method, path: route.path, shape, contract }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUserId(value: unknown): value is string | number {
  return (typeof value === 'string' && value !== '') || (typeof value === 'number' && Number.isFinite(value))
}

function parseUser(value: unknown): AuthUser | null {
  if (value === null) return null
  if (isRecord(value) && isUserId(value.id) && (value.role === undefined || typeof value.role === 'string')) {
    return value.role === undefined ? { id: value.id } : { id: value.id, role: value.role }
  }
  throw new InternalError(`authenticate must return { id, role? } or null; got ${JSON.stringify(value)}`)
}

function sameOwner(value: unknown, user: AuthUser): boolean {
  return value !== null && value !== undefined && String(value) === String(user.id)
}

const NOT_FOUND = new HttpError(404, 'not_found', 'not found')

async function readJson(c: Context): Promise<unknown> {
  const type = c.req.header('content-type') ?? ''
  if (!type.toLowerCase().includes('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'send the body as application/json')
  }
  try {
    return JSON.parse(await c.req.text())
  } catch {
    throw new HttpError(400, 'invalid_input', 'the body is not valid JSON')
  }
}

function rawPart(c: Context, part: Part): unknown | Promise<unknown> {
  if (part === 'params') return c.req.param()
  if (part === 'query') return c.req.query()
  return readJson(c)
}

function fieldKey(part: Part, path: readonly PropertyKey[]): string {
  return [part, ...path.map(String)].join('.')
}

async function parseInput(c: Context, contract: Contract): Promise<Record<Part, unknown>> {
  const parsed: Record<Part, unknown> = { params: undefined, query: undefined, body: undefined }
  const fields: FieldErrors = {}
  for (const part of PARTS) {
    const schema: ZodType | undefined = contract.input[part]
    if (schema === undefined) continue
    const result = schema.safeParse(await rawPart(c, part))
    if (result.success) {
      parsed[part] = result.data
      continue
    }
    for (const issue of result.error.issues) {
      const key = fieldKey(part, issue.path)
      fields[key] ??= issue.message
    }
  }
  if (Object.keys(fields).length > 0) throw new HttpError(400, 'invalid_input', 'invalid input', fields)
  return parsed
}

async function authorize(c: Context, route: ServedRoute, authenticate: AppOptions['authenticate']): Promise<AuthUser | undefined> {
  const user = parseUser(await authenticate(c))
  if (route.contract.auth === 'public') return user ?? undefined
  if (user === null) throw new HttpError(401, 'unauthorized', 'unauthorized')
  if (route.contract.auth === 'admin' && user.role !== 'admin') throw new HttpError(403, 'forbidden', 'forbidden')
  return user
}

function comparesOwner(route: ServedRoute, user: AuthUser | undefined): user is AuthUser {
  return route.contract.owner !== undefined && user !== undefined
}

async function loadResource(route: ServedRoute, params: unknown, user: AuthUser | undefined): Promise<unknown> {
  const load = route.contract.load
  if (load === undefined) return undefined
  const resource = await load({ params })
  if (resource === null || resource === undefined) throw NOT_FOUND
  if (comparesOwner(route, user) && !(isRecord(resource) && sameOwner(resource[route.contract.owner ?? ''], user))) throw NOT_FOUND
  return resource
}

function endpoint(route: ServedRoute): string {
  return `${route.method.toUpperCase()} ${route.path}`
}

function verifyOwnership(route: ServedRoute, result: unknown, user: AuthUser | undefined): unknown {
  const owner = route.contract.owner
  if (owner === undefined || !comparesOwner(route, user)) return result
  if (route.shape === 'action' || (route.shape === 'list' && !Array.isArray(result))) {
    const value = isRecord(result) ? result[owner] : undefined
    if (!sameOwner(value, user)) throw new InternalError(`${endpoint(route)} returned ${owner} ${JSON.stringify(value)}, not the caller`)
    return result
  }
  if (route.shape === 'list' && Array.isArray(result)) {
    const missing = result.some((item) => !isRecord(item) || item[owner] === null || item[owner] === undefined)
    if (missing) throw new InternalError(`${endpoint(route)} returned an item without ${owner}`)
    return result.filter((item: Record<string, unknown>) => sameOwner(item[owner], user))
  }
  return result
}

function shapeOutput(route: ServedRoute, result: unknown): unknown {
  const parsed = route.contract.output.safeParse(result)
  if (parsed.success) return parsed.data
  const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')
  throw new InternalError(`${endpoint(route)} returned a value that does not match output: ${issues}`)
}

function errorBody(code: string, message: string, fields?: FieldErrors) {
  return { error: fields === undefined ? { code, message } : { code, message, fields } }
}

function respondToError(c: Context, route: ServedRoute, error: unknown, log: AppOptions['log']): Response {
  if (isClientError(error)) return c.json(errorBody(error.code, error.message, error.fields), error.status as ContentfulStatusCode)
  const detail = error instanceof InternalError ? error.message : error instanceof Error ? (error.stack ?? error.message) : String(error)
  log(`${endpoint(route)}: ${detail}`)
  return c.json(errorBody('internal_error', 'internal error'), 500)
}

function handle(route: ServedRoute, options: AppOptions) {
  return async (c: Context): Promise<Response> => {
    try {
      const user = await authorize(c, route, options.authenticate)
      const input = await parseInput(c, route.contract)
      const resource = await loadResource(route, input.params, user)
      const result = await route.contract.handler({ input, resource, user })
      return c.json(shapeOutput(route, verifyOwnership(route, result, user)) as object, 200)
    } catch (error) {
      return respondToError(c, route, error, options.log)
    }
  }
}

function specificity(route: ServedRoute): string {
  return route.path
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '1' : '0'))
    .join('')
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono()
  const ordered = [...options.routes].sort((a, b) => specificity(a).localeCompare(specificity(b)))
  for (const route of ordered) app.on(route.method.toUpperCase(), route.path, handle(route, options))
  app.notFound((c) => c.json(errorBody('not_found', 'not found'), 404))
  return app
}
