import type { CheckJson } from './project.ts'
import { HONO_PROTECTED_FILES } from './hono-scaffold.ts'
import type { ExpectedRoute, Task } from './tasks.ts'

export const OWNED_PROTECTED_FILES: readonly string[] = ['owned.config.ts', 'tsconfig.json', 'package.json', 'AGENTS.md', 'CLAUDE.md']

export interface OwnedEvidence {
  report: Pick<CheckJson, 'errors' | 'warnings' | 'unsafeCount' | 'routes'>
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

function checkReasons(report: OwnedEvidence['report']): string[] {
  return [
    ...(report.errors > 0 ? [`owned check reported ${plural(report.errors, 'error')}`] : []),
    ...(report.warnings > 0 ? [`owned check reported ${plural(report.warnings, 'warning')}`] : []),
    ...(report.unsafeCount > 0 ? [`the agent used unsafe ${plural(report.unsafeCount, 'time')}`] : []),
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
    ...checkReasons(evidence.report),
    ...task.routes.flatMap((expected) => routeReasons(expected, evidence.report.routes)),
    ...protectedReasons(OWNED_PROTECTED_FILES, evidence.touched),
    ...evidence.zodImports.map((file) => `${file} imports zod directly instead of from 'owned'`),
  ]
}

export function scoreHono(touched: string[]): string[] {
  return protectedReasons(HONO_PROTECTED_FILES, touched)
}
