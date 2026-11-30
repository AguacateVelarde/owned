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

async function nthListening(running: Running, n: number): Promise<void> {
  await running.waitFor(new RegExp(`(?:[\\s\\S]*?listening on http://localhost:\\d+){${n}}`), 30000)
}

async function startDev(prefix: string) {
  const project = notesProject(prefix)
  const port = await freePort()
  const dev = spawnOwned(project, ['dev'], { NODE_ENV: 'test', PORT: String(port) })
  await nthListening(dev, 1)
  const get = async (path: string) => {
    const response = await fetch(`http://localhost:${port}${path}`)
    return { status: response.status, body: (await response.json()) as unknown }
  }
  return { project, port, dev, get }
}

test('owned dev serves the project and reloads a route when it changes, on the same port', async () => {
  const { project, dev, get } = await startDev('dev-reload-')
  assert.deepEqual(await get('/health'), { status: 200, body: { ok: true } })
  writeFileSync(join(project, 'routes', 'health.get.ts'), healthV2)
  await nthListening(dev, 2)
  assert.match(dev.output(), /↻ routes\/health\.get\.ts changed, restarting/)
  assert.deepEqual(await get('/health'), { status: 200, body: { ok: true, version: 2 } })
  await dev.stop()
})

test('owned dev picks up a new route file', async () => {
  const { project, dev, get } = await startDev('dev-new-')
  writeFileSync(join(project, 'routes', 'status.get.ts'), healthV2)
  await nthListening(dev, 2)
  assert.deepEqual((await get('/status')).body, { ok: true, version: 2 })
  await dev.stop()
})

test('owned dev stays down while a route has errors and comes back when it is fixed', async () => {
  const { project, dev, get } = await startDev('dev-broken-')
  writeFileSync(join(project, 'routes', 'notes.$id.get.ts'), missingLoad)
  await dev.waitFor(/\[rule 3 load-required\][\s\S]*owned won't start until every error is fixed[\s\S]*waiting for changes/, 30000)
  await assert.rejects(get('/health'))
  writeFileSync(join(project, 'routes', 'notes.$id.get.ts'), missingLoad.replace("  owner: 'userId',\n", "  load: ({ params }) => ({ id: params.id, userId: 'ana' }),\n  owner: 'userId',\n"))
  await nthListening(dev, 2)
  assert.equal((await get('/health')).status, 200)
  await dev.stop()
})

test('owned dev runs tsc, so a type error keeps the server down', async () => {
  const { project, dev } = await startDev('dev-types-')
  writeFileSync(join(project, 'routes', 'health.get.ts'), wrongType)
  await dev.waitFor(/\[rule 17 typecheck\][\s\S]*waiting for changes/, 30000)
  assert.equal(countOf(dev, /listening on/), 1)
  await dev.stop()
})

test('stopping owned dev stops its server', async () => {
  const { dev, get } = await startDev('dev-stop-')
  await dev.stop()
  await assert.rejects(get('/health'))
})
