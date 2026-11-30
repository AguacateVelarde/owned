import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { listen, MAX_BODY_BYTES, type Fetch } from '../../src/runtime/server.ts'

async function serving(fetch: Fetch, run: (port: number, logged: string[]) => Promise<void>) {
  const logged: string[] = []
  const server = await listen(fetch, 0, (message) => logged.push(message))
  try {
    await run(server.port, logged)
  } finally {
    await server.close()
  }
}

test('requests reach fetch with their method, path, query, headers and body', async () => {
  let seen: { method: string; url: string; header: string | null; body: string } | undefined
  const fetchHandler: Fetch = async (req) => {
    seen = { method: req.method, url: new URL(req.url).pathname + new URL(req.url).search, header: req.headers.get('x-user-id'), body: await req.text() }
    return new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json', 'x-trace': 'abc' } })
  }
  await serving(fetchHandler, async (port) => {
    const response = await fetch(`http://localhost:${port}/notes?limit=2`, { method: 'POST', headers: { 'x-user-id': 'ana' }, body: '{"text":"hi"}' })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('x-trace'), 'abc')
    assert.deepEqual(await response.json(), { ok: true })
    assert.deepEqual(seen, { method: 'POST', url: '/notes?limit=2', header: 'ana', body: '{"text":"hi"}' })
  })
})

test('repeated request headers and every set-cookie survive the adapter', async () => {
  let accept: string | null = null
  const fetchHandler: Fetch = (req) => {
    accept = req.headers.get('x-tag')
    const headers = new Headers()
    headers.append('set-cookie', 'a=1')
    headers.append('set-cookie', 'b=2')
    return new Response('{}', { headers })
  }
  await serving(fetchHandler, async (port) => {
    const cookies = await new Promise<string[] | undefined>((resolve, reject) => {
      const req = request({ port, path: '/', headers: { 'x-tag': ['one', 'two'] } }, (res) => {
        res.resume()
        resolve(res.headers['set-cookie'])
      })
      req.on('error', reject)
      req.end()
    })
    assert.deepEqual(cookies, ['a=1', 'b=2'])
    assert.equal(accept, 'one, two')
  })
})

test('a body over the limit is a 413 before fetch runs', async () => {
  let called = false
  await serving(() => {
    called = true
    return new Response('{}')
  }, async (port) => {
    const response = await fetch(`http://localhost:${port}/`, { method: 'POST', body: 'x'.repeat(MAX_BODY_BYTES + 1) })
    assert.equal(response.status, 413)
    assert.equal(called, false)
  })
})

test('a body exactly at the limit is accepted', async () => {
  await serving(async (req) => new Response(JSON.stringify({ size: (await req.text()).length })), async (port) => {
    const response = await fetch(`http://localhost:${port}/`, { method: 'POST', body: 'x'.repeat(MAX_BODY_BYTES) })
    assert.deepEqual(await response.json(), { size: MAX_BODY_BYTES })
  })
})

test('a fetch that throws is a logged 500', async () => {
  await serving(() => {
    throw new Error('adapter boom')
  }, async (port, logged) => {
    const response = await fetch(`http://localhost:${port}/x`)
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: { code: 'internal_error', message: 'internal error' } })
    assert.match(logged.join('\n'), /GET \/x: Error: adapter boom/)
  })
})

test('a port in use is rejected', async () => {
  await serving(() => new Response('{}'), async (port) => {
    await assert.rejects(listen(() => new Response('{}'), port, () => {}), /EADDRINUSE/)
  })
})
