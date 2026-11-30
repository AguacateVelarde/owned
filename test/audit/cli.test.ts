import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../../bin/owned.ts', import.meta.url))
const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))

function owned(cwd: string, ...args: string[]) {
  const env = { ...process.env }
  delete env.OWNED_CHECK
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('owned audit prints the report for a clean project and exits 0', () => {
  const { code, stdout } = owned(fixture('clean'), 'audit')
  assert.equal(code, 0)
  assert.match(stdout, /^owned audit: a contract report, not a professional security audit\n/)
  assert.match(stdout, /^USER {4}GET {5}\/orders {4}ok {2}owner: userId \(filtered in memory ⚠\)$/m)
  assert.match(stdout, /^PUBLIC {2}GET {5}\/products {2}ok$/m)
  assert.match(stdout, /0 unsafe uses · 0 errors · 0 warnings\n$/)
})

test('owned audit reports a broken project without failing', () => {
  const { code, stdout } = owned(fixture('broken'), 'audit')
  assert.equal(code, 0)
  assert.match(stdout, /DELETE {2}\/orders\/:id +✗ 1 error/)
  assert.match(stdout, /owned dev and owned start refuse to boot until they are fixed/)
})

test('owned audit outside a project exits 2', () => {
  const { code, stderr } = owned(fixture('no-routes'), 'audit')
  assert.equal(code, 2)
  assert.match(stderr, /no routes\/ directory/)
})

test('owned audit takes no options', () => {
  const { code, stderr } = owned(fixture('clean'), 'audit', '--json')
  assert.equal(code, 2)
  assert.match(stderr, /unknown option --json/)
})
