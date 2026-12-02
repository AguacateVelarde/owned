import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publishManifest, rewriteDeclarationImports } from '../../scripts/manifest.ts'

const source = {
  name: 'owned',
  version: '0.1.0',
  private: true,
  description: 'd',
  keywords: ['api'],
  license: 'MIT',
  repository: { type: 'git', url: 'git+https://github.com/AguacateVelarde/owned.git' },
  type: 'module',
  exports: { '.': './src/index.ts' },
  bin: { owned: './bin/owned.ts' },
  engines: { node: '>=22.18' },
  files: ['README.md'],
  scripts: { test: 'node --test' },
  devDependencies: { typescript: '^7.0.2' },
  peerDependencies: { typescript: '>=5.8' },
  peerDependenciesMeta: { typescript: { optional: true } },
  dependencies: { hono: '^4.13.22', zod: '^4.6.7' },
}

test('the published manifest points at the compiled files', () => {
  const manifest = publishManifest(source)
  assert.deepEqual(manifest.exports, {
    '.': { types: './src/index.d.ts', default: './src/index.js' },
    './supabase': { types: './src/supabase/index.d.ts', default: './src/supabase/index.js' },
  })
  assert.deepEqual(manifest.bin, { owned: './bin/owned.js' })
})

test('the published manifest keeps what users install and drops what only the repo needs', () => {
  const manifest = publishManifest(source)
  assert.deepEqual(Object.keys(manifest).sort(), [
    'bin',
    'dependencies',
    'description',
    'engines',
    'exports',
    'keywords',
    'license',
    'name',
    'peerDependencies',
    'peerDependenciesMeta',
    'repository',
    'type',
    'version',
  ])
  assert.equal(manifest.version, '0.1.0')
  assert.deepEqual(manifest.dependencies, source.dependencies)
})

test('a manifest without the published fields is refused', () => {
  assert.throws(() => publishManifest({ ...source, version: undefined }), /package\.json needs version/)
  assert.throws(() => publishManifest({ ...source, dependencies: undefined }), /package\.json needs dependencies/)
})

test('declaration files import their siblings as .js', () => {
  const source = [
    "export { z } from 'zod';",
    "export { defineRoute } from './define.ts';",
    "export type { Auth } from '../types.ts';",
    "import type { Contract } from './contract/contract.ts';",
    "type C = import('./contract/contract.ts').Contract;",
    "export { x } from './not-ts.json';",
  ].join('\n')
  assert.equal(
    rewriteDeclarationImports(source),
    [
      "export { z } from 'zod';",
      "export { defineRoute } from './define.js';",
      "export type { Auth } from '../types.js';",
      "import type { Contract } from './contract/contract.js';",
      "type C = import('./contract/contract.js').Contract;",
      "export { x } from './not-ts.json';",
    ].join('\n'),
  )
})
