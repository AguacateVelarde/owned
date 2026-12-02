import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publishManifest } from '../../scripts/manifest.ts'

const src = fileURLToPath(new URL('../../src', import.meta.url))
const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as Record<string, unknown>

test('nothing outside src/supabase imports Supabase, so projects without it never load it', () => {
  const offenders = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.includes(`${join('src', 'supabase')}`))
    .filter((path) => /from ['"]@supabase\/|from ['"]\.\.?\/(?:\.\.\/)*supabase\//.test(readFileSync(path, 'utf8')))
  assert.deepEqual(offenders, [])
})

test('Supabase is an optional peer dependency, exported under owned/supabase', () => {
  assert.equal((manifest.peerDependencies as Record<string, string>)['@supabase/supabase-js'], '>=2.118.0')
  assert.deepEqual((manifest.peerDependenciesMeta as Record<string, unknown>)['@supabase/supabase-js'], { optional: true })
  assert.equal((manifest.dependencies as Record<string, string>)['@supabase/supabase-js'], undefined)
  assert.equal((manifest.exports as Record<string, string>)['./supabase'], './src/supabase/index.ts')
})

test('the published package exports owned/supabase as compiled JavaScript with types', () => {
  const published = publishManifest(manifest)
  assert.deepEqual((published.exports as Record<string, unknown>)['./supabase'], { types: './src/supabase/index.d.ts', default: './src/supabase/index.js' })
})
