import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveProjectTsc } from '../src/check/typecheck.ts'
import { publishManifest, rewriteDeclarationImports, type Manifest } from './manifest.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')

rmSync(dist, { recursive: true, force: true })

const tsc = resolveProjectTsc(root)
if (tsc === undefined) throw new Error('typescript is not installed; run npm install')
const compiled = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.build.json')], { stdio: 'inherit' })
if (compiled.status !== 0) process.exit(compiled.status ?? 1)

for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.d.ts')) continue
  const path = join(entry.parentPath, entry.name)
  writeFileSync(path, rewriteDeclarationImports(readFileSync(path, 'utf8')))
}
rmSync(join(dist, 'bin', 'owned.d.ts'))

const source = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Manifest
writeFileSync(join(dist, 'package.json'), `${JSON.stringify(publishManifest(source), null, 2)}\n`)
for (const file of ['README.md', 'LICENSE']) copyFileSync(join(root, file), join(dist, file))
chmodSync(join(dist, 'bin', 'owned.js'), 0o755)

process.stdout.write(`built ${source.name as string}@${source.version as string} into dist/\n`)
