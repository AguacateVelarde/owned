import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findSecretKeyUse, serverFiles } from '../../src/check/secrets.ts'

const roots: string[] = []
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'owned-secrets-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

test('the server is every route, owned.config.ts, and every file they import, however deep', () => {
  const root = project({
    'owned.config.ts': "import { verify } from './lib/auth.ts'\n",
    'lib/auth.ts': "export const verify = 1\n",
    'routes/notes.get.ts': "import { getDb } from '../db.ts'\nconst x = await import('../lib/lazy.ts')\n",
    'db.ts': "export { helper } from './lib/helper.ts'\n",
    'lib/helper.ts': 'export const helper = 1\n',
    'lib/lazy.ts': 'export const lazy = 1\n',
    'scripts/seed.ts': "import { getDb } from '../db.ts'\n",
  })
  assert.deepEqual(serverFiles(root, ['routes/notes.get.ts']), ['db.ts', 'lib/auth.ts', 'lib/helper.ts', 'lib/lazy.ts', 'owned.config.ts', 'routes/notes.get.ts'])
})

test('a Supabase secret key anywhere the server runs is an error, named in the file that holds it', () => {
  const root = project({
    'owned.config.ts': 'export default {}\n',
    'routes/admin.get.ts': "import { admin } from '../lib/admin.ts'\n",
    'lib/admin.ts': "export const admin = createClient(url, process.env.SUPABASE_SECRET_KEY)\n",
    'routes/notes.get.ts': "const key = 'sb_secret_abc123'\n",
    'routes/legacy.get.ts': "const key = process.env.SUPABASE_SERVICE_ROLE_KEY\n",
  })
  const violations = findSecretKeyUse(root, ['routes/admin.get.ts', 'routes/legacy.get.ts', 'routes/notes.get.ts'])
  assert.deepEqual(violations.map((v) => [v.id, v.rule, v.file]), [
    ['supabase-secret-key', 18, 'lib/admin.ts'],
    ['supabase-secret-key', 18, 'routes/legacy.get.ts'],
    ['supabase-secret-key', 18, 'routes/notes.get.ts'],
  ])
  assert.match(violations[0]?.message ?? '', /bypasses row level security/)
  assert.match(violations[0]?.fix ?? '', /scripts\//)
})

test('scripts the server never imports may use the secret key', () => {
  const root = project({
    'owned.config.ts': 'export default {}\n',
    'routes/notes.get.ts': 'export default {}\n',
    'scripts/seed.ts': 'const key = process.env.SUPABASE_SECRET_KEY\n',
  })
  assert.deepEqual(findSecretKeyUse(root, ['routes/notes.get.ts']), [])
})

test('the publishable key and a missing config are fine', () => {
  const root = project({ 'routes/notes.get.ts': 'const key = process.env.SUPABASE_PUBLISHABLE_KEY\n' })
  assert.deepEqual(findSecretKeyUse(root, ['routes/notes.get.ts']), [])
})

test('owned check reports a secret key used through a route import, and fails', async () => {
  const { runCheck } = await import('../../src/check/run.ts')
  const root = project({
    'owned.config.ts': 'export default { authenticate: () => null }\n',
    'routes/health.get.ts': "import { z } from 'zod'\nimport { admin } from '../lib/admin.ts'\nexport default { auth: 'public', input: {}, output: z.object({ ok: z.boolean() }), handler: () => ({ ok: admin }) }\n",
    'lib/admin.ts': 'export const admin = typeof process.env.SUPABASE_SECRET_KEY === "string"\n',
  })
  const outcome = await runCheck(root, { typecheck: false })
  assert.equal(outcome.kind, 'checked')
  if (outcome.kind === 'checked') {
    const secrets = outcome.result.violations.filter((v) => v.id === 'supabase-secret-key')
    assert.deepEqual(secrets.map((v) => [v.file, v.severity]), [['lib/admin.ts', 'error']])
  }
})
