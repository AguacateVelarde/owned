import { plural, summarize, type CheckedRoute, type CheckResult } from '../check/format.ts'
import type { Enforcement, Ownership } from '../contract/exposure.ts'

const HEADER = 'owned audit: a contract report, not a professional security audit'
const BOOT_BLOCKED = 'run npx owned check for the fixes; owned dev and owned start refuse to boot until they are fixed'
const AUTH_WIDTH = 8
const METHOD_WIDTH = 8
const GAP = 2

const ENFORCEMENT_LABEL: Record<Enforcement, string> = {
  'before-handler': 'verified before handler',
  response: 'verified in response',
  'list-filter': 'filtered in memory ⚠',
}

function ownershipDetail(ownership: Ownership): string {
  switch (ownership.kind) {
    case 'public':
      return ''
    case 'admin':
      return 'admin only, no owner comparison'
    case 'owned':
      return `owner: ${ownership.owner} (${ENFORCEMENT_LABEL[ownership.enforcement]})`
    case 'not-owned':
      return 'no owner (unsafe.noOwner)'
    case 'undeclared':
      return 'no owner declared'
  }
}

function endpoint(route: CheckedRoute): string {
  return `${route.method.toUpperCase()} ${route.path}`
}

function routeLines(route: CheckedRoute, errors: number, pathWidth: number): string[] {
  const head = (route.auth ?? '?').toUpperCase().padEnd(AUTH_WIDTH) + route.method.toUpperCase().padEnd(METHOD_WIDTH) + route.path.padEnd(pathWidth)
  if (errors > 0 || route.exposure === null) return [`${head}✗ ${plural(errors, 'error')}`]
  const detail = ownershipDetail(route.exposure.ownership)
  const status = detail === '' ? `${head}ok` : `${head}ok${' '.repeat(GAP)}${detail}`
  const fields = route.exposure.fields
  return fields.length === 0 ? [status] : [status, `${' '.repeat(AUTH_WIDTH + METHOD_WIDTH)}returns ${fields.join(', ')}`]
}

function routesBlock(result: CheckResult, errorsIn: (file: string) => number): string[] {
  if (result.routes.length === 0) return ['no routes yet']
  const pathWidth = Math.max(...result.routes.map((r) => r.path.length)) + GAP
  return result.routes.flatMap((route) => routeLines(route, errorsIn(route.file), pathWidth))
}

function unsafeBlock(routes: CheckedRoute[]): string[] {
  const lines = routes.flatMap((route) => (route.exposure?.unsafe ?? []).map(({ key, reason }) => `  ${endpoint(route)}  ${key}: "${reason}"`))
  return lines.length === 0 ? [] : ['unsafe exceptions:', ...lines]
}

function notesBlock(routes: CheckedRoute[], errorsIn: (file: string) => number): string[] {
  return routes.flatMap((route) => {
    const ownership = route.exposure?.ownership
    if (ownership?.kind !== 'owned' || ownership.enforcement !== 'list-filter' || errorsIn(route.file) > 0) return []
    return [`⚠ ${endpoint(route)}  filtered in memory: use where ${ownership.owner} = ctx.user.id in your query`]
  })
}

export function formatAudit(result: CheckResult): string {
  const counts = summarize(result.violations)
  const errorsIn = (file: string) => result.violations.filter((v) => v.file === file && v.severity === 'error').length
  const blocked = counts.errors === 0 ? [] : [`✗ ${plural(counts.errors, 'error')}: ${BOOT_BLOCKED}`]
  const totals = [plural(counts.unsafeCount, 'unsafe use'), plural(counts.errors, 'error'), plural(counts.warnings, 'warning')].join(' · ')
  const blocks = [[HEADER], routesBlock(result, errorsIn), unsafeBlock(result.routes), notesBlock(result.routes, errorsIn), blocked, [totals]]
  return `${blocks.filter((block) => block.length > 0).map((block) => block.join('\n')).join('\n\n')}\n`
}
