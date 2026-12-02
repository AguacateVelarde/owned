import { createHmac, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

const KID = 'test-key-1'

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url')
}

function newKey(): { privateKey: KeyObject; jwk: Record<string, unknown> } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'ES256', use: 'sig' } }
}

export interface FakeSupabase {
  url: string
  token: (claims: Record<string, unknown>) => string
  tokenFromOtherProject: (claims: Record<string, unknown>) => string
  legacyToken: (claims: Record<string, unknown>) => string
  breakJwks: () => void
  close: () => Promise<void>
}

export function claimsFor(sub: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return { sub, aud: 'authenticated', role: 'authenticated', iat: now, exp: now + 3600, app_metadata: {}, user_metadata: {}, is_anonymous: false, ...extra }
}

function es256(privateKey: KeyObject, claims: Record<string, unknown>): string {
  const head = base64url(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: KID }))
  const body = base64url(JSON.stringify(claims))
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' })
  return `${head}.${body}.${base64url(signature)}`
}

export async function startFakeSupabase(): Promise<FakeSupabase> {
  const project = newKey()
  const other = newKey()
  let jwksBroken = false
  const server: Server = createServer((req, res) => {
    if (req.url?.startsWith('/auth/v1/.well-known/jwks.json')) {
      if (jwksBroken) {
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ message: 'unavailable' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ keys: [project.jwk] }))
      return
    }
    if (req.url?.startsWith('/auth/v1/user')) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    token: (claims) => es256(project.privateKey, claims),
    tokenFromOtherProject: (claims) => es256(other.privateKey, claims),
    legacyToken: (claims) => {
      const head = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
      const body = base64url(JSON.stringify(claims))
      const mac = createHmac('sha256', 'legacy-secret').update(`${head}.${body}`).digest()
      return `${head}.${body}.${base64url(mac)}`
    },
    breakJwks: () => {
      jwksBroken = true
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}
