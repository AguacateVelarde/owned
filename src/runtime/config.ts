import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from 'hono'

export const CONFIG_FILE = 'owned.config.ts'

export interface LoadedConfig {
  authenticate: (c: Context) => unknown
}

export type ConfigOutcome = { ok: true; config: LoadedConfig } | { ok: false; message: string }

const CONFIG_TEMPLATE = `import { defineConfig } from 'owned'

export default defineConfig({
  authenticate: async (c) => null,
})`

function isAuthenticate(value: unknown): value is LoadedConfig['authenticate'] {
  return typeof value === 'function'
}

export async function loadConfig(root: string): Promise<ConfigOutcome> {
  const path = join(root, CONFIG_FILE)
  if (!existsSync(path)) return { ok: false, message: `${CONFIG_FILE} not found in ${root}; run npx owned init, or create it:\n${CONFIG_TEMPLATE}` }
  try {
    const mod = (await import(pathToFileURL(path).href)) as { default?: { authenticate?: unknown } }
    const authenticate = mod.default?.authenticate
    if (isAuthenticate(authenticate)) return { ok: true, config: { authenticate } }
    return { ok: false, message: `${CONFIG_FILE} must export default defineConfig({ authenticate })\n${CONFIG_TEMPLATE}` }
  } catch (error) {
    return { ok: false, message: `${CONFIG_FILE} failed to load: ${error instanceof Error ? error.message : String(error)}` }
  }
}
