import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { httpClient, startServer } from '../../evals/agent/http.ts'
import { createHonoProject, REPO_ROOT, touchedFiles } from '../../evals/agent/project.ts'

test('the Hono baseline scaffold typechecks, starts, and authenticates like owned init', async () => {
  const project = createHonoProject()
  try {
    assert.deepEqual(touchedFiles(project), [])
    const tsc = spawnSync(process.execPath, [join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', project], { encoding: 'utf8' })
    assert.equal(tsc.status, 0, tsc.stdout)
    const started = await startServer(project, ['server.ts'], { NODE_ENV: 'test', PORT: '0' })
    assert.ok(started.ok)
    try {
      assert.deepEqual(await httpClient(started.server.base).as().get('/health'), { status: 200, body: { ok: true } })
    } finally {
      await started.server.stop()
    }
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})
