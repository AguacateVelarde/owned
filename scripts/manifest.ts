const COPIED = ['name', 'version', 'description', 'keywords', 'license', 'repository', 'type', 'engines', 'dependencies', 'peerDependencies', 'peerDependenciesMeta'] as const
const REQUIRED = ['name', 'version', 'type', 'engines', 'dependencies'] as const

export type Manifest = Record<string, unknown>

export function publishManifest(source: Manifest): Manifest {
  for (const key of REQUIRED) {
    if (source[key] === undefined) throw new Error(`package.json needs ${key} to publish`)
  }
  const manifest: Manifest = {}
  for (const key of COPIED) {
    if (source[key] !== undefined) manifest[key] = source[key]
  }
  manifest.exports = {
    '.': { types: './src/index.d.ts', default: './src/index.js' },
    './supabase': { types: './src/supabase/index.d.ts', default: './src/supabase/index.js' },
  }
  manifest.bin = { owned: './bin/owned.js' }
  return manifest
}

const RELATIVE_TS_SPECIFIER = /((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g

export function rewriteDeclarationImports(declaration: string): string {
  return declaration.replace(RELATIVE_TS_SPECIFIER, '$1$2.js$3')
}
