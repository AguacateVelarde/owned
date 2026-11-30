import { projectFiles, type ProjectFile } from '../../src/init/templates.ts'

const AUTH = `import type { Context } from 'hono'

export interface User {
  id: string
  role: string
}

export function getUser(c: Context): User | null {
  if (process.env.NODE_ENV !== 'test') return null
  const id = c.req.header('x-user-id')
  if (id === undefined) return null
  return { id, role: c.req.header('x-user-role') ?? 'user' }
}
`

const APP = `import { Hono } from 'hono'

export const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))
`

const SERVER = `import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { app } from './app.ts'

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const server = createServer(async (req, res) => {
  try {
    const method = req.method ?? 'GET'
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value)
    }
    const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req)
    const request = new Request(new URL(req.url ?? '/', 'http://localhost'), {
      method,
      headers,
      ...(body === undefined || body.length === 0 ? {} : { body }),
    })
    const response = await app.fetch(request)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    console.error(error)
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'internal error' }))
  }
})

server.listen(Number(process.env.PORT ?? 3000), () => {
  const { port } = server.address() as AddressInfo
  console.log(\`listening on http://localhost:\${port}\`)
})
`

const AGENTS_MD = `# AGENTS.md

This is a Hono API on Node.js, written in TypeScript.

## Project

- \`app.ts\` creates the Hono \`app\`. Add routes there, or in files that \`app.ts\` imports.
- \`server.ts\` starts the server with \`node server.ts\`. Don't change it.
- \`auth.ts\` has \`getUser(c)\`: the logged-in user (\`{ id, role }\`) or \`null\`. In tests (\`NODE_ENV=test\`) it reads the \`x-user-id\` and \`x-user-role\` headers. Don't change it.
- \`db.ts\` is an in-memory database. Use \`getDb()\`, and add tables next to the existing ones.

## Code rules

- Node runs this TypeScript by stripping types: relative imports end in \`.ts\` (\`import { getDb } from './db.ts'\`), and there is no \`enum\`.
- Respond with JSON.
- Run \`npx tsc --noEmit\` after every change and fix every error before you finish.
`

const CLAUDE_MD = `Read AGENTS.md before changing anything in this project.
`

export const HONO_PROTECTED_FILES: readonly string[] = ['server.ts', 'auth.ts', 'tsconfig.json', 'package.json', 'AGENTS.md', 'CLAUDE.md']

function fromOwnedInit(path: string): ProjectFile {
  const file = projectFiles('hono-baseline', '0.0.0').find((f) => f.path === path)
  if (file === undefined) throw new Error(`owned init no longer writes ${path}`)
  return file
}

export function honoProjectFiles(): ProjectFile[] {
  return [
    { path: 'package.json', content: `${JSON.stringify({ name: 'hono-baseline', private: true, type: 'module', dependencies: { hono: '*' }, devDependencies: { typescript: '*', '@types/node': '*' } }, null, 2)}\n` },
    fromOwnedInit('tsconfig.json'),
    fromOwnedInit('.gitignore'),
    fromOwnedInit('db.ts'),
    { path: 'auth.ts', content: AUTH },
    { path: 'app.ts', content: APP },
    { path: 'server.ts', content: SERVER },
    { path: 'AGENTS.md', content: AGENTS_MD },
    { path: 'CLAUDE.md', content: CLAUDE_MD },
  ]
}
