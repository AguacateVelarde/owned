import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { notesProject, spawnOwned, type Running } from '../helpers/project.ts'

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

const healthV2 = `import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'public',
  input: {},
  output: z.object({ ok: z.literal(true), version: z.literal(2) }),
  handler: () => ({ ok: true, version: 2 }),
})
`

const missingLoad = `import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'user',
  input: { params: z.object({ id: z.string() }) },
  owner: 'userId',
  output: z.object({ id: z.string() }),
  handler: ({ input }) => ({ id: input.params.id }),
})
`

const wrongType = `import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'public',
  input: {},
  output: z.object({ ok: z.literal(true) }),
  handler: () => ({ ok: 'yes' }),
})
`

function countOf(running: Running, pattern: RegExp): number {
  return running.output().match(new RegExp(pattern.source, 'g'))?.length ?? 0
}

async function nthServing(running: Running, n: number): Promise<void> {
  await running.waitFor(new RegExp(`(?:[\\s\\S]*?\\d+ routes? · serving){${n}}`), 30000)
}

interface DevReport {
  status: string
  testUsers: boolean
  internalPort: number | null
  counts: { errors: number }
  routes: Array<{ method: string; path: string; description: string }>
  violations: Array<{ id: string; file: string }>
}

async function startDev(prefix: string) {
  const project = notesProject(prefix)
  const port = await freePort()
  const dev = spawnOwned(project, ['dev'], { NODE_ENV: 'test', PORT: String(port) })
  await nthServing(dev, 1)
  const get = async (path: string) => {
    const response = await fetch(`http://localhost:${port}${path}`)
    return { status: response.status, body: (await response.json()) as unknown }
  }
  const report = async () => (await get('/_owned/report')).body as DevReport
  return { project, port, dev, get, report }
}

test('owned dev serves the project and reloads a route when it changes, on the same port', async () => {
  const { project, dev, get, port } = await startDev('dev-reload-')
  assert.match(dev.output(), new RegExp(`owned dev on http://localhost:${port} · panel http://localhost:${port}/_owned`))
  assert.deepEqual(await get('/health'), { status: 200, body: { ok: true } })
  writeFileSync(join(project, 'routes', 'health.get.ts'), healthV2)
  await nthServing(dev, 2)
  assert.match(dev.output(), /↻ routes\/health\.get\.ts changed, restarting/)
  assert.deepEqual(await get('/health'), { status: 200, body: { ok: true, version: 2 } })
  await dev.stop()
})

test('owned dev picks up a new route file', async () => {
  const { project, dev, get } = await startDev('dev-new-')
  writeFileSync(join(project, 'routes', 'status.get.ts'), healthV2)
  await nthServing(dev, 2)
  assert.deepEqual((await get('/status')).body, { ok: true, version: 2 })
  await dev.stop()
})

test('the panel and its report are served at /_owned, with every route in plain words', async () => {
  const { dev, port, report } = await startDev('dev-panel-')
  const page = await fetch(`http://localhost:${port}/_owned`)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type') ?? '', /text\/html/)
  assert.match(await page.text(), /<title>owned dev<\/title>/)
  const current = await report()
  assert.equal(current.status, 'serving')
  assert.equal(current.testUsers, true)
  assert.deepEqual(
    current.routes.map((r) => [r.method, r.path, r.description]),
    [
      ['GET', '/health', 'Anyone can call it, even without logging in.'],
      ['GET', '/me', "Returns the caller's own record."],
      ['DELETE', '/notes/:id', 'Only the owner can delete it.'],
      ['GET', '/notes', 'Each user sees only their own items.'],
      ['POST', '/notes', "Saves it as the caller's, whatever the request says."],
    ],
  )
  await dev.stop()
})

test('while a route has errors the API answers 503, the panel explains why, and fixing it brings it back', async () => {
  const { project, dev, get, report } = await startDev('dev-broken-')
  writeFileSync(join(project, 'routes', 'notes.$id.get.ts'), missingLoad)
  await dev.waitFor(/\[rule 3 load-required\][\s\S]*owned won't start until every error is fixed[\s\S]*waiting for changes/, 30000)
  const down = await get('/health')
  assert.equal(down.status, 503)
  assert.deepEqual((down.body as { error: { code: string } }).error.code, 'not_serving')
  const current = await report()
  assert.equal(current.status, 'down')
  assert.deepEqual(current.violations.map((v) => [v.file, v.id]), [['routes/notes.$id.get.ts', 'load-required']])
  writeFileSync(join(project, 'routes', 'notes.$id.get.ts'), missingLoad.replace("  owner: 'userId',\n", "  load: ({ params }) => ({ id: params.id, userId: 'ana' }),\n  owner: 'userId',\n"))
  await nthServing(dev, 2)
  assert.equal((await get('/health')).status, 200)
  await dev.stop()
})

test('owned dev runs tsc, so a type error keeps the server down', async () => {
  const { project, dev } = await startDev('dev-types-')
  writeFileSync(join(project, 'routes', 'health.get.ts'), wrongType)
  await dev.waitFor(/\[rule 17 typecheck\][\s\S]*waiting for changes/, 30000)
  assert.equal(countOf(dev, /· serving/), 1)
  await dev.stop()
})

test('stopping owned dev stops its server', async () => {
  const { dev, get } = await startDev('dev-stop-')
  await dev.stop()
  await assert.rejects(get('/health'))
})

test('if owned dev is killed outright, its internal server stops too instead of lingering', async () => {
  const { dev, report } = await startDev('dev-kill-')
  const internal = (await report()).internalPort
  assert.ok(internal !== null)
  dev.child.kill('SIGKILL')
  await dev.exited
  const deadline = Date.now() + 5000
  let stillUp = true
  while (stillUp && Date.now() < deadline) {
    stillUp = await fetch(`http://localhost:${internal}/health`).then(() => true, () => false)
    if (stillUp) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(stillUp, false)
})
