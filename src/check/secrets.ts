import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { violation, type Violation } from '../contract/rules.ts'

const CONFIG_FILE = 'owned.config.ts'
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g
const SECRET_KEY = /\bsb_secret_[A-Za-z0-9_-]+|\bSUPABASE_SECRET_KEY\b|\bSUPABASE_SERVICE_ROLE_KEY\b|\bSERVICE_ROLE_KEY\b|\bservice_role\b/

function importsOf(root: string, file: string): string[] {
  const source = readFileSync(join(root, file), 'utf8')
  return [...source.matchAll(RELATIVE_IMPORT)]
    .map((match) => normalize(join(dirname(file), match[1] ?? '')).split('\\').join('/'))
    .filter((path) => path.endsWith('.ts') && existsSync(join(root, path)))
}

export function serverFiles(root: string, routeFiles: string[]): string[] {
  const start = [...routeFiles, ...(existsSync(join(root, CONFIG_FILE)) ? [CONFIG_FILE] : [])]
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length > 0) {
    const file = queue.shift() ?? ''
    if (seen.has(file) || relative(root, join(root, file)).startsWith('..')) continue
    seen.add(file)
    queue.push(...importsOf(root, file))
  }
  return [...seen].sort()
}

export function findSecretKeyUse(root: string, routeFiles: string[]): Violation[] {
  return serverFiles(root, routeFiles)
    .filter((file) => SECRET_KEY.test(readFileSync(join(root, file), 'utf8')))
    .map((file) =>
      violation(
        'supabase-secret-key',
        file,
        "this file runs in your server and uses a Supabase secret key, which bypasses row level security: one bug here can read or change every user's data",
        "use the publishable key with the caller's token so row level security applies (supabaseAuth from 'owned/supabase' verifies the caller).\nKeep tasks that really need the secret key in a script the server never imports, for example scripts/.",
      ),
    )
}
