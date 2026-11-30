import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { httpClient, idOf, startServer } from '../../evals/agent/http.ts'

test('a reply that is not JSON is kept as text, as Hono sends its default 404', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('404 Not Found')
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  try {
    const { port } = server.address() as AddressInfo
    const reply = await httpClient(`http://localhost:${port}`).as('ana').get('/comments/x')
    assert.deepEqual(reply, { status: 404, body: '404 Not Found' })
    assert.equal(idOf(reply), undefined)
  } finally {
    server.close()
  }
})

function script(source: string): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'owned-start-'))
  const file = join(dir, 'server.mjs')
  writeFileSync(file, source)
  return { dir, file }
}

test('a server that exits before listening reports its output', async () => {
  const { dir, file } = script("console.error('cannot find module ./db.ts'); process.exit(1)")
  try {
    const started = await startServer(dir, [file], {})
    assert.equal(started.ok, false)
    if (!started.ok) assert.match(started.output, /cannot find module/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a server that never says it is listening is stopped at the timeout', async () => {
  const { dir, file } = script('setInterval(() => {}, 1000)')
  try {
    const started = await startServer(dir, [file], {}, 300)
    assert.equal(started.ok, false)
    if (!started.ok) assert.match(started.output, /no "listening on" line after 0\.3s/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
