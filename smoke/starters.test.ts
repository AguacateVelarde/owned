import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { HONO_STARTER, OWNED_NPM, type Framework } from '../evals/agent/frameworks.ts'
import { httpClient, startServer } from '../evals/agent/http.ts'
import { setupStats, touchedFiles } from '../evals/agent/project.ts'
import { taskById } from '../evals/agent/tasks.ts'

async function starts(framework: Framework, path: string) {
  const started = Date.now()
  const project = framework.createProject()
  try {
    const setup = setupStats(project, Date.now() - started)
    assert.deepEqual(touchedFiles(project), [])
    assert.ok(setup.files > 0 && setup.dependencies > 0 && setup.nodeModulesBytes > 0, JSON.stringify(setup))
    const server = await startServer(project, [...framework.serverArgs], { NODE_ENV: 'test', PORT: '0' })
    assert.ok(server.ok, server.ok ? '' : server.output)
    try {
      assert.equal((await httpClient(server.server.base).as().get(path)).status, 200)
    } finally {
      await server.server.stop()
    }
    return { project, setup }
  } catch (error) {
    rmSync(project, { recursive: true, force: true })
    throw error
  }
}

test('npx owned init with the published package installs, passes owned check and serves', async () => {
  const { project } = await starts(OWNED_NPM, '/health')
  try {
    const task = taskById('comments-prototype')
    assert.ok(task !== undefined)
    const compliance = OWNED_NPM.compliance(project, task)
    assert.equal(compliance.check?.errors, 0)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
})

test('the official Hono starter installs and serves', async () => {
  const { project } = await starts(HONO_STARTER, '/')
  rmSync(project, { recursive: true, force: true })
})
