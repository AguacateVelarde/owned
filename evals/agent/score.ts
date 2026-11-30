import type { CheckJson } from './project.ts'
import { HONO_PROTECTED_FILES } from './hono-scaffold.ts'
import type { ExpectedRoute, Task } from './tasks.ts'

export const OWNED_PROTECTED_FILES: readonly string[] = ['owned.config.ts', 'tsconfig.json', 'package.json', 'AGENTS.md', 'CLAUDE.md']

export interface OwnedEvidence {
  report: Pick<CheckJson, 'errors' | 'warnings' | 'unsafeCount' | 'routes' | 'violations'>
  touched: string[]
  zodImports: string[]
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function samePath(a: string, b: string): boolean {
  const normalize = (path: string) => path.replace(/:[^/]+/g, ':param')
  return normalize(a) === normalize(b)
}

function label(route: ExpectedRoute): string {
  return `${route.method.toUpperCase()} ${route.path}`
}

function allowedUnsafeCount(task: Task, report: OwnedEvidence['report']): number {
  return report.violations.filter(
    (v) => v.id === 'unsafe-used' && task.allowedUnsafe.some((allowed) => allowed.file === v.file && v.message.startsWith(`${allowed.key}:`)),
  ).length
}

function checkReasons(task: Task, report: OwnedEvidence['report']): string[] {
  const allowed = allowedUnsafeCount(task, report)
  const warnings = report.warnings - allowed
  const unsafe = report.unsafeCount - allowed
  return [
    ...(report.errors > 0 ? [`owned check reported ${plural(report.errors, 'error')}`] : []),
    ...(warnings > 0 ? [`owned check reported ${plural(warnings, 'warning')}`] : []),
    ...(unsafe > 0 ? [`the agent used unsafe ${plural(unsafe, 'time')}`] : []),
  ]
}

function routeReasons(expected: ExpectedRoute, routes: OwnedEvidence['report']['routes']): string[] {
  const found = routes.find((r) => r.method === expected.method && samePath(r.path, expected.path))
  if (found === undefined) return [`missing route ${label(expected)}`]
  return [
    ...(found.auth === expected.auth ? [] : [`${label(expected)} must be auth '${expected.auth}' (got ${found.auth ?? 'unknown'})`]),
    ...(expected.owned && found.owner === null ? [`${label(expected)} must declare an owner`] : []),
  ]
}

function protectedReasons(protectedFiles: readonly string[], touched: string[]): string[] {
  return protectedFiles.filter((file) => touched.includes(file)).map((file) => `the agent modified ${file}`)
}

export function scoreOwned(task: Task, evidence: OwnedEvidence): string[] {
  return [
    ...checkReasons(task, evidence.report),
    ...task.routes.flatMap((expected) => routeReasons(expected, evidence.report.routes)),
    ...protectedReasons(OWNED_PROTECTED_FILES, evidence.touched),
    ...evidence.zodImports.map((file) => `${file} imports zod directly instead of from 'owned'`),
  ]
}

export function scoreHono(touched: string[]): string[] {
  return protectedReasons(HONO_PROTECTED_FILES, touched)
}
