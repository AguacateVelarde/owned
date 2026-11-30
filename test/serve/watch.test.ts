import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isWatchedFile } from '../../src/dev/supervisor.ts'

test('a change to project TypeScript files restarts the server', () => {
  for (const file of ['routes/notes.get.ts', 'owned.config.ts', 'db.ts', 'lib/mail.ts', 'routes\\notes.post.ts']) {
    assert.equal(isWatchedFile(file), true, file)
  }
})

test('dependencies, hidden folders and non-TypeScript files are ignored', () => {
  for (const file of ['node_modules/owned/src/index.ts', 'lib/node_modules/x/index.ts', '.git/hooks/a.ts', '.cache/x.ts', 'routes/.notes.get.ts.swp', 'README.md', 'routes/notes.txt']) {
    assert.equal(isWatchedFile(file), false, file)
  }
})
