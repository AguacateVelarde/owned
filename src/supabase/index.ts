import { createClient, type AuthError } from '@supabase/supabase-js'
import type { Context } from 'hono'
import type { AuthUser } from '../define.ts'

export interface SupabaseAuthOptions {
  url: string
  publishableKey: string
  allowAnonymous?: boolean
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const BEARER = /^Bearer\s+(\S+)$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jwtRole(key: string): unknown {
  const payload = key.split('.')[1]
  if (payload === undefined) return undefined
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown
    return isRecord(claims) ? claims.role : undefined
  } catch {
    return undefined
  }
}

function checkUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`SUPABASE_URL must be your project URL, like https://<project>.supabase.co; got ${JSON.stringify(url)}`)
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && LOCAL_HOSTS.has(parsed.hostname))) {
    throw new Error(`SUPABASE_URL must use https (http is only allowed for a local Supabase); got ${url}`)
  }
}

function checkKey(key: string): void {
  if (key.trim() === '') throw new Error('supabaseAuth needs the project publishable key (SUPABASE_PUBLISHABLE_KEY)')
  if (key.startsWith('sb_secret_') || jwtRole(key) === 'service_role') {
    throw new Error('supabaseAuth got a secret key. It bypasses row level security and must never be used to check users; use the publishable key (sb_publishable_...)')
  }
}

function unreachable(error: AuthError): boolean {
  return error.name === 'AuthRetryableFetchError' || (typeof error.status === 'number' && error.status >= 500)
}

function roleOf(claims: Record<string, unknown>): string {
  const appMetadata = claims.app_metadata
  return isRecord(appMetadata) && typeof appMetadata.role === 'string' ? appMetadata.role : 'user'
}

function audienceIncludes(aud: unknown, expected: string): boolean {
  return aud === expected || (Array.isArray(aud) && aud.includes(expected))
}

export function supabaseAuth(options: SupabaseAuthOptions): (c: Context) => Promise<AuthUser | null> {
  checkUrl(options.url)
  checkKey(options.publishableKey)
  const client = createClient(options.url, options.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `owned-supabase-${new URL(options.url).origin}`,
    },
  })
  return async (c) => {
    const token = c.req.header('authorization')?.match(BEARER)?.[1]
    if (token === undefined) return null
    const { data, error } = await client.auth.getClaims(token)
    if (error !== null) {
      if (unreachable(error)) throw new Error(`could not verify the token with Supabase: ${error.message}`)
      return null
    }
    const claims = data?.claims as unknown
    if (!isRecord(claims)) return null
    if (typeof claims.sub !== 'string' || claims.sub === '') return null
    if (claims.role !== 'authenticated' || !audienceIncludes(claims.aud, 'authenticated')) return null
    if (claims.is_anonymous === true && options.allowAnonymous !== true) return null
    return { id: claims.sub, role: roleOf(claims) }
  }
}
