import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { analyzeRoute, analyzeRouteFile } from '../contract/analyze.ts'
import type { Violation } from '../contract/rules.ts'
import type { Auth } from '../types.ts'
import type { Exposure } from '../contract/exposure.ts'
import { servedRoute, type ServedRoute } from '../runtime/app.ts'
import type { CheckedRoute, CheckResult } from './format.ts'
import { translateLoadError, type LoadFailure } from './load-error.ts'
import { findSecretKeyUse } from './secrets.ts'
import { runTypecheck } from './typecheck.ts'

export type CheckOutcome = { kind: 'no-routes'; routesDir: string } | { kind: 'checked'; result: CheckResult; served: ServedRoute[] }

export interface CheckOptions {
  typecheck: boolean
}

type Loaded = { ok: true; def: unknown } | { ok: false; failure: LoadFailure }

async function listRouteFiles(routesDir: string): Promise<string[]> {
  const entries = await readdir(routesDir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(routesDir, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort()
}

function asLoadFailure(error: unknown): LoadFailure {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    return { name: error.name, code: typeof code === 'string' ? code : undefined, message: error.message }
  }
  return { name: 'Error', code: undefined, message: String(error) }
}

async function loadDefaultExport(path: string): Promise<Loaded> {
  try {
    const mod = (await import(pathToFileURL(path).href)) as { default?: unknown }
    return { ok: true, def: mod.default }
  } catch (error) {
    return { ok: false, failure: asLoadFailure(error) }
  }
}

interface Declared {
  auth: Auth | undefined
  owner: string | undefined
  exposure: Exposure | undefined
}

const UNKNOWN: Declared = { auth: undefined, owner: undefined, exposure: undefined }

interface CheckedFile {
  summary?: CheckedRoute
  served?: ServedRoute
  violations: Violation[]
}

async function checkFile(root: string, routesDir: string, file: string): Promise<CheckedFile> {
  const fileAnalysis = analyzeRouteFile(file)
  const location = `routes/${file}`
  const report = (found: Violation[], declared: Declared) => {
    const violations = found.map((v) => ({ ...v, file: location }))
    const { route, shape } = fileAnalysis
    if (route === undefined || shape === undefined) return { violations }
    const summary: CheckedRoute = {
      file: location,
      method: route.method,
      path: route.path,
      shape,
      auth: declared.auth ?? null,
      owner: declared.owner ?? null,
      exposure: declared.exposure ?? null,
    }
    return { summary, violations }
  }

  if (!file.endsWith('.ts')) return report(fileAnalysis.violations, UNKNOWN)

  const loaded = await loadDefaultExport(join(routesDir, file))
  if (!loaded.ok) {
    return report([...fileAnalysis.violations, translateLoadError(root, file, loaded.failure, existsSync)], UNKNOWN)
  }
  const analysis = analyzeRoute(file, loaded.def)
  const served = servedRoute(analysis)
  const checked = report(analysis.violations, analysis)
  return served === undefined ? checked : { ...checked, served }
}

export async function runCheck(root: string, options: CheckOptions = { typecheck: true }): Promise<CheckOutcome> {
  const routesDir = join(root, 'routes')
  if (!existsSync(routesDir)) return { kind: 'no-routes', routesDir }

  const routes: CheckedRoute[] = []
  const served: ServedRoute[] = []
  const violations: Violation[] = []
  const routeFiles = await listRouteFiles(routesDir)
  for (const file of routeFiles) {
    const checked = await checkFile(root, routesDir, file)
    if (checked.summary !== undefined) routes.push(checked.summary)
    if (checked.served !== undefined) served.push(checked.served)
    violations.push(...checked.violations)
  }
  violations.push(...findSecretKeyUse(root, routeFiles.filter((file) => file.endsWith('.ts')).map((file) => `routes/${file}`)))
  if (options.typecheck) violations.push(...(await runTypecheck(root)))
  return { kind: 'checked', result: { routes, violations }, served }
}
