import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../../src/runtime/config.ts'
import { freshProject } from '../helpers/project.ts'

function projectWithConfig(content: string | undefined): string {
  const dir = freshProject('config-')
  if (content !== undefined) writeFileSync(join(dir, 'owned.config.ts'), content)
  return dir
}

test('a config with authenticate loads', async () => {
  const outcome = await loadConfig(projectWithConfig('export default { authenticate: () => ({ id: "ana" }) }\n'))
  assert.equal(outcome.ok, true)
  if (outcome.ok) assert.deepEqual(await outcome.config.authenticate({} as never), { id: 'ana' })
})

test('a missing config says how to create one', async () => {
  const outcome = await loadConfig(projectWithConfig(undefined))
  assert.equal(outcome.ok, false)
  if (!outcome.ok) assert.match(outcome.message, /owned\.config\.ts not found[\s\S]*defineConfig/)
})

test('a config without authenticate is rejected', async () => {
  const outcome = await loadConfig(projectWithConfig('export default { authenticate: "yes" }\n'))
  assert.equal(outcome.ok, false)
  if (!outcome.ok) assert.match(outcome.message, /must export default defineConfig\(\{ authenticate \}\)/)
})

test('a config without a default export is rejected', async () => {
  const outcome = await loadConfig(projectWithConfig('export const authenticate = () => null\n'))
  assert.equal(outcome.ok, false)
})

test('a config that throws on import reports why', async () => {
  const outcome = await loadConfig(projectWithConfig('throw new Error("no SESSION_SECRET")\n'))
  assert.equal(outcome.ok, false)
  if (!outcome.ok) assert.match(outcome.message, /owned\.config\.ts failed to load: no SESSION_SECRET/)
})
