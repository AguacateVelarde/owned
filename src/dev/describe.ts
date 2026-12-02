import type { CheckedRoute } from '../check/format.ts'
import type { Method } from '../types.ts'

const OWNER_VERBS: Record<Method, string> = {
  get: 'read',
  post: 'add to',
  put: 'change',
  patch: 'change',
  delete: 'delete',
}

export function describeRoute(route: CheckedRoute): string {
  const ownership = route.exposure?.ownership
  if (ownership === undefined) return 'Has errors. Fix them and owned will serve it.'
  switch (ownership.kind) {
    case 'public':
      return 'Anyone can call it, even without logging in.'
    case 'admin':
      return 'Only admins can call it.'
    case 'not-owned':
      return `Any logged-in user, with no owner check. The reason given: "${ownership.reason}".`
    case 'undeclared':
      return 'Any logged-in user. It has no owner yet, so owned check reports an error.'
    case 'owned':
      if (ownership.enforcement === 'list-filter') return 'Each user sees only their own items.'
      if (ownership.enforcement === 'before-handler') return `Only the owner can ${OWNER_VERBS[route.method]} it.`
      return route.shape === 'list' ? "Returns the caller's own record." : "Saves it as the caller's, whatever the request says."
  }
}

export function explainStatus(status: number, body: unknown, testUsers: boolean): string {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: { message?: unknown; fields?: unknown } }).error : undefined
  const message = typeof error?.message === 'string' ? error.message : ''
  if (status >= 200 && status < 300) return 'It worked.'
  if (status === 401) {
    return testUsers ? 'Nobody is logged in. Pick a user to send it as.' : 'Nobody is logged in. Test users only work when owned dev runs with NODE_ENV=test.'
  }
  if (status === 403) return 'Only admins can do this.'
  if (status === 404) return 'Not found, or it belongs to someone else. owned answers the same in both cases, so nobody can tell which.'
  if (status === 400) {
    const fields = typeof error?.fields === 'object' && error.fields !== null ? Object.entries(error.fields as Record<string, unknown>) : []
    const details = fields.map(([field, problem]) => `${field}: ${String(problem)}`).join('; ')
    return `The request doesn't match what this route accepts.${details === '' ? '' : ` ${details}`}`
  }
  if (status === 413) return 'The body is larger than 1 MB.'
  if (status === 415) return 'Send the body as JSON.'
  if (status === 503) return "owned isn't serving right now. Fix the errors shown above and it starts again."
  if (status >= 500) return 'Something broke inside the route. The terminal running owned dev shows what happened.'
  return `The route said no: ${message}`
}
