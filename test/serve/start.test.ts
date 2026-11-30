import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { notesProject, spawnOwned } from '../helpers/project.ts'

async function startNotes(prefix: string) {
  const project = notesProject(prefix)
  const server = spawnOwned(project, ['start'], { NODE_ENV: 'test', PORT: '0' })
  const [, port] = await server.waitFor(/listening on http:\/\/localhost:(\d+)/)
  const call = async (method: string, path: string, user?: string, body?: unknown) => {
    const headers: Record<string, string> = {}
    if (user !== undefined) headers['x-user-id'] = user
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await fetch(`http://localhost:${port}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    })
    return { status: response.status, body: (await response.json()) as unknown }
  }
  return { project, server, call }
}

test('owned start serves the routes and keeps every user to their own notes', async () => {
  const { server, call } = await startNotes('start-')
  assert.deepEqual(await call('GET', '/health'), { status: 200, body: { ok: true } })

  const created = await call('POST', '/notes', 'ana', { text: 'ana only', userId: 'bob' })
  assert.equal(created.status, 200)
  const note = created.body as { id: string; userId: string; text: string }
  assert.equal(note.userId, 'ana')

  assert.deepEqual(await call('GET', '/notes', 'bob'), { status: 200, body: [] })
  assert.equal((await call('DELETE', `/notes/${note.id}`, 'bob')).status, 404)
  assert.equal((await call('GET', '/notes')).status, 401)
  assert.deepEqual((await call('GET', '/notes', 'ana')).body, [note])
  assert.deepEqual(await call('DELETE', `/notes/${note.id}`, 'ana'), { status: 200, body: { ok: true } })
  assert.deepEqual((await call('GET', '/notes', 'ana')).body, [])
  await server.stop()
})

test('owned start rejects bodies over 1 MB with 413', async () => {
  const { server, call } = await startNotes('start-big-')
  const res = await call('POST', '/notes', 'ana', JSON.stringify({ text: 'x'.repeat(1024 * 1024 + 1) }))
  assert.equal(res.status, 413)
  assert.deepEqual(res.body, { error: { code: 'payload_too_large', message: 'the body is larger than 1 MB' } })
  await server.stop()
})

test('owned start refuses to boot while a route has errors', async () => {
  const project = notesProject('start-broken-')
  writeFileSync(
    join(project, 'routes', 'notes.$id.get.ts'),
    `import { defineRoute, z } from 'owned'\n\nexport default defineRoute({\n  auth: 'user',\n  input: { params: z.object({ id: z.string() }) },\n  owner: 'userId',\n  output: z.object({ id: z.string() }),\n  handler: ({ input }) => ({ id: input.params.id }),\n})\n`,
  )
  const server = spawnOwned(project, ['start'], { NODE_ENV: 'test', PORT: '0' })
  assert.equal(await server.exited, 1)
  assert.match(server.output(), /\[rule 3 load-required\]/)
  assert.match(server.output(), /owned won't start until every error is fixed/)
  assert.doesNotMatch(server.output(), /listening/)
})

test('owned start needs owned.config.ts', async () => {
  const project = notesProject('start-noconfig-')
  rmSync(join(project, 'owned.config.ts'))
  const server = spawnOwned(project, ['start'], { PORT: '0' })
  assert.equal(await server.exited, 1)
  assert.match(server.output(), /owned\.config\.ts not found/)
})

test('without NODE_ENV=test the generated config lets nobody in', async () => {
  const project = notesProject('start-prod-')
  const server = spawnOwned(project, ['start'], { NODE_ENV: 'production', PORT: '0' })
  const [, port] = await server.waitFor(/listening on http:\/\/localhost:(\d+)/)
  const response = await fetch(`http://localhost:${port}/notes`, { headers: { 'x-user-id': 'ana' } })
  assert.equal(response.status, 401)
  await server.stop()
})

test('owned start rejects a PORT that is not a port', async () => {
  const server = spawnOwned(notesProject('start-port-'), ['start'], { PORT: 'http' })
  assert.equal(await server.exited, 2)
  assert.match(server.output(), /PORT must be a number from 0 to 65535; got http/)
})

test('owned start and owned dev need a routes/ directory', async () => {
  const project = notesProject('start-noroutes-')
  rmSync(join(project, 'routes'), { recursive: true })
  for (const command of ['start', 'dev']) {
    const run = spawnOwned(project, [command], { PORT: '0' })
    assert.equal(await run.exited, 2)
    assert.match(run.output(), /no routes\/ directory/)
  }
})

test('owned start explains a port that is already taken', async () => {
  const { server, call } = await startNotes('start-taken-')
  const port = server.output().match(/localhost:(\d+)/)?.[1] ?? ''
  assert.equal((await call('GET', '/health')).status, 200)
  const second = spawnOwned(notesProject('start-taken2-'), ['start'], { NODE_ENV: 'test', PORT: port })
  assert.equal(await second.exited, 1)
  assert.match(second.output(), new RegExp(`could not listen on port ${port}: .*EADDRINUSE.*; set PORT to a free port`))
  await server.stop()
})

test('owned start prints warnings but still boots', async () => {
  const project = notesProject('start-warn-')
  writeFileSync(
    join(project, 'routes', 'me.get.ts'),
    `import { defineRoute, z } from 'owned'\n\nexport default defineRoute({\n  auth: 'user',\n  input: {},\n  output: z.object({ id: z.string() }),\n  unsafe: { noOwner: 'returns only the caller from ctx.user' },\n  handler: ({ user }) => ({ id: String(user.id) }),\n})\n`,
  )
  const server = spawnOwned(project, ['start'], { NODE_ENV: 'test', PORT: '0' })
  await server.waitFor(/listening on/)
  assert.match(server.output(), /⚠ routes\/me\.get\.ts {2}\[rule 14 unsafe-used\]/)
  await server.stop()
})
