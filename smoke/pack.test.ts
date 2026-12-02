import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUTE_TEMPLATES } from '../src/init/templates.ts'

const repo = fileURLToPath(new URL('..', import.meta.url))
const dist = join(repo, 'dist')
const work = mkdtempSync(join(tmpdir(), 'owned-pack-'))
after(() => rmSync(work, { recursive: true, force: true }))

function run(cwd: string, command: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

function npm(cwd: string, ...args: string[]) {
  const result = run(cwd, 'npm', args)
  assert.equal(result.code, 0, `npm ${args.join(' ')} failed:\n${result.stderr}`)
  return result.stdout
}

const packed = JSON.parse(npm(repo, 'pack', dist, '--json', '--pack-destination', work)) as Array<{ filename: string; files: Array<{ path: string }> }>
const tarball = join(work, packed[0]?.filename ?? '')
const packedFiles = (packed[0]?.files ?? []).map((f) => f.path)

const tool = join(work, 'tool')
mkdirSync(tool)
npm(tool, 'init', '-y')
npm(tool, 'install', tarball, '--no-audit', '--no-fund', '--prefer-offline')
const toolBin = join(tool, 'node_modules', '.bin', 'owned')

const project = join(work, 'notes-api')
mkdirSync(project)
const initialized = run(project, toolBin, ['init'])
const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
manifest.dependencies.owned = `file:${tarball}`
writeFileSync(join(project, 'package.json'), JSON.stringify(manifest, null, 2))
npm(project, 'install', '--no-audit', '--no-fund', '--prefer-offline')
for (const template of ROUTE_TEMPLATES) writeFileSync(join(project, 'routes', template.file), template.content)
const projectBin = join(project, 'node_modules', '.bin', 'owned')

test('the tarball ships compiled JavaScript and types, not sources or tests', () => {
  for (const file of ['package.json', 'README.md', 'LICENSE', 'bin/owned.js', 'src/index.js', 'src/index.d.ts', 'src/cli.js', 'src/runtime/app.js', 'src/supabase/index.js', 'src/supabase/index.d.ts']) {
    assert.ok(packedFiles.includes(file), file)
  }
  assert.deepEqual(packedFiles.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts')), [])
  assert.deepEqual(packedFiles.filter((f) => f.startsWith('test/') || f.startsWith('evals/') || f.startsWith('smoke/')), [])
})

test('a project without Supabase installed never loads it', () => {
  const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
  assert.equal(pkg.dependencies?.['@supabase/supabase-js'], undefined)
  const loaded = run(project, process.execPath, ['--input-type=module', '-e', "import('owned').then((m) => console.log(typeof m.defineRoute))"])
  assert.equal(loaded.stdout.trim(), 'function', loaded.stderr)
})

test('the installed bin runs owned init from inside node_modules', () => {
  assert.equal(initialized.code, 0, initialized.stderr)
  assert.match(initialized.stdout, /created AGENTS\.md/)
})

test('owned check passes on the templates, tsc included, with the installed package', () => {
  const checked = run(project, projectBin, ['check', '--json'])
  const report = JSON.parse(checked.stdout) as { ok: boolean; violations: unknown[]; routes: unknown[] }
  assert.deepEqual(report.violations, [])
  assert.equal(report.routes.length, 5)
  assert.equal(checked.code, 0)
})

test('the published types reject a handler that returns the wrong shape', () => {
  const file = join(project, 'routes', 'typed.get.ts')
  writeFileSync(file, `import { defineRoute, z } from 'owned'\n\nexport default defineRoute({\n  auth: 'public',\n  input: {},\n  output: z.object({ ok: z.literal(true) }),\n  handler: () => ({ ok: 'yes' }),\n})\n`)
  try {
    const checked = run(project, projectBin, ['check', '--json'])
    const report = JSON.parse(checked.stdout) as { violations: Array<{ id: string; file: string; message: string }> }
    const typeErrors = report.violations.filter((v) => v.id === 'typecheck')
    assert.ok(typeErrors.some((v) => v.file === 'routes/typed.get.ts' && /TS2322/.test(v.message)), JSON.stringify(report.violations))
  } finally {
    rmSync(file)
  }
})

test('owned audit runs with the installed package', () => {
  const audited = run(project, projectBin, ['audit'])
  assert.equal(audited.code, 0, audited.stderr)
  assert.match(audited.stdout, /USER {4}DELETE {2}\/notes\/:id {2}ok {2}owner: userId \(verified before handler\)/)
})

test('owned start serves the project and keeps users apart, httpError included', async () => {
  writeFileSync(
    join(project, 'routes', 'conflict.post.ts'),
    `import { defineRoute, httpError, z } from 'owned'\n\nexport default defineRoute({\n  auth: 'public',\n  input: {},\n  output: z.object({ ok: z.boolean() }),\n  handler: () => {\n    throw httpError(409, 'conflict', 'already there')\n  },\n})\n`,
  )
  const child = spawn(projectBin, ['start'], { cwd: project, env: { ...process.env, NODE_ENV: 'test', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
  after(() => child.kill('SIGTERM'))
  let output = ''
  const port = await new Promise<string>((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      output += chunk.toString()
      const match = output.match(/listening on http:\/\/localhost:(\d+)/)
      if (match?.[1] !== undefined) resolve(match[1])
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('close', () => reject(new Error(`owned start exited:\n${output}`)))
  })
  const call = async (method: string, path: string, user?: string, body?: unknown) => {
    const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' }
    if (user !== undefined) headers['x-user-id'] = user
    const response = await fetch(`http://localhost:${port}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  const created = await call('POST', '/notes', 'ana', { text: 'hi' })
  assert.equal(created.status, 200)
  assert.deepEqual(await call('GET', '/notes', 'bob'), { status: 200, body: [] as unknown as Record<string, unknown> })
  assert.equal((await call('DELETE', `/notes/${String(created.body.id)}`, 'bob')).status, 404)
  assert.deepEqual(await call('POST', '/conflict'), { status: 409, body: { error: { code: 'conflict', message: 'already there' } } })
  child.kill('SIGTERM')
})
