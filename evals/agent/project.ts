import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { honoProjectFiles } from './hono-scaffold.ts'

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

export const OWNED_BIN = join(REPO_ROOT, 'bin', 'owned.ts')
export const SOLUTIONS_ROOT = join(REPO_ROOT, 'test', 'fixtures', 'eval-solutions')
const START_VARIANTS: Record<string, string> = { owned: 'good', hono: 'secure' }

function run(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: withoutOwnedCheck() })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd}:\n${result.stderr}${result.stdout}`)
  }
  return result.stdout
}

function withoutOwnedCheck(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.OWNED_CHECK
  return env
}

function git(cwd: string, ...args: string[]): string {
  return run('git', ['-c', 'user.name=owned-eval', '-c', 'user.email=owned-eval@localhost', ...args], cwd)
}

function linkShared(modules: string): void {
  mkdirSync(join(modules, '@types'), { recursive: true })
  mkdirSync(join(modules, '.bin'), { recursive: true })
  symlinkSync(join(REPO_ROOT, 'node_modules', 'typescript'), join(modules, 'typescript'), 'dir')
  symlinkSync(join(REPO_ROOT, 'node_modules', '@types', 'node'), join(modules, '@types', 'node'), 'dir')
  symlinkSync(join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), join(modules, '.bin', 'tsc'))
}

function commitBaseline(project: string, message: string): string {
  git(project, 'init', '--quiet')
  git(project, 'add', '--all')
  git(project, 'commit', '--quiet', '--message', message)
  return project
}

export function createProject(): string {
  const project = mkdtempSync(join(tmpdir(), 'owned-eval-'))
  run(process.execPath, [OWNED_BIN, 'init'], project)
  const modules = join(project, 'node_modules')
  linkShared(modules)
  symlinkSync(REPO_ROOT, join(modules, 'owned'), 'dir')
  symlinkSync(OWNED_BIN, join(modules, '.bin', 'owned'))
  return commitBaseline(project, 'owned init')
}

export function createHonoProject(): string {
  const project = mkdtempSync(join(tmpdir(), 'hono-eval-'))
  for (const file of honoProjectFiles()) {
    mkdirSync(dirname(join(project, file.path)), { recursive: true })
    writeFileSync(join(project, file.path), file.content)
  }
  const modules = join(project, 'node_modules')
  linkShared(modules)
  symlinkSync(join(REPO_ROOT, 'node_modules', 'hono'), join(modules, 'hono'), 'dir')
  return commitBaseline(project, 'hono scaffold')
}

export function applyStart(project: string, solution: string, framework: string): void {
  const variant = START_VARIANTS[framework]
  if (variant === undefined) throw new Error(`no starting point for ${framework}`)
  cpSync(join(SOLUTIONS_ROOT, solution, framework, variant), project, { recursive: true })
  git(project, 'add', '--all')
  git(project, 'commit', '--quiet', '--message', `starting point: ${solution}`)
}

export function touchedFiles(project: string): string[] {
  return git(project, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.slice(3))
    .sort()
}

export function filesImportingZod(project: string): string[] {
  const routes = join(project, 'routes')
  return readdirSync(routes, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => /from\s+['"]zod['"]/.test(readFileSync(path, 'utf8')))
    .map((path) => path.slice(project.length + 1))
    .sort()
}

export interface CheckViolation {
  id: string
  severity: string
  file: string
  message: string
}

export interface CheckJson {
  errors: number
  warnings: number
  unsafeCount: number
  routes: Array<{ method: string; path: string; auth: string | null; owner: string | null }>
  violations: CheckViolation[]
}

export const INSTALLED_OWNED_BIN = join('node_modules', 'owned', 'bin', 'owned.js')

export function checkProject(project: string, bin = OWNED_BIN): CheckJson {
  const result = spawnSync(process.execPath, [bin, 'check', '--json'], { cwd: project, encoding: 'utf8', env: withoutOwnedCheck() })
  return JSON.parse(result.stdout) as CheckJson
}

export interface SetupStats {
  initMs: number
  files: number
  dependencies: number
  nodeModulesBytes: number
}

export interface CodeStats {
  filesChanged: number
  linesAdded: number
  linesRemoved: number
  dependenciesAdded: string[]
}

const IGNORED_IN_DIFF = ['package-lock.json']

function dependencyNames(project: string, ref?: string): string[] {
  const text = ref === undefined ? readFileSync(join(project, 'package.json'), 'utf8') : git(project, 'show', `${ref}:package.json`)
  const manifest = JSON.parse(text) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
  return [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})].sort()
}

function directoryBytes(dir: string): number {
  const result = spawnSync('du', ['-sk', dir], { encoding: 'utf8' })
  const kilobytes = Number(result.stdout.split(/\s/)[0])
  return Number.isFinite(kilobytes) ? kilobytes * 1024 : 0
}

export function setupStats(project: string, initMs: number): SetupStats {
  return {
    initMs,
    files: git(project, 'ls-files').split('\n').filter((line) => line !== '').length,
    dependencies: dependencyNames(project).length,
    nodeModulesBytes: directoryBytes(join(project, 'node_modules')),
  }
}

export function codeStats(project: string): CodeStats {
  git(project, 'add', '--intent-to-add', '--all')
  const rows = git(project, 'diff', '--numstat', 'HEAD')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.split('\t'))
    .filter((cols) => !IGNORED_IN_DIFF.includes(cols[2] ?? ''))
  const before = new Set(dependencyNames(project, 'HEAD'))
  return {
    filesChanged: rows.length,
    linesAdded: rows.reduce((sum, cols) => sum + (Number(cols[0]) || 0), 0),
    linesRemoved: rows.reduce((sum, cols) => sum + (Number(cols[1]) || 0), 0),
    dependenciesAdded: dependencyNames(project).filter((name) => !before.has(name)),
  }
}

const NPM_QUIET = ['--no-audit', '--no-fund']

export function ownedRelease(): string {
  return (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }).version
}

export function createOwnedNpmProject(version = ownedRelease()): string {
  const project = mkdtempSync(join(tmpdir(), 'owned-npm-'))
  run('npx', ['-y', `owned@${version}`, 'init'], project)
  run('npm', ['install', ...NPM_QUIET], project)
  return commitBaseline(project, `npx owned@${version} init`)
}

export function createHonoStarterProject(): string {
  const project = mkdtempSync(join(tmpdir(), 'hono-starter-'))
  run('npm', ['create', '-y', 'hono@latest', '.', '--', '--template', 'nodejs', '--pm', 'npm', '--install'], project)
  return commitBaseline(project, 'npm create hono@latest')
}
