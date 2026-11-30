import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderAgentsMd } from '../../src/init/agents-md.ts'
import { renderSkill } from '../../src/init/skill.ts'
import { ROUTE_TEMPLATES } from '../../src/init/templates.ts'

const repoFile = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')

function frontmatter(skill: string): Record<string, string> {
  const match = skill.match(/^---\n([\s\S]*?)\n---\n/)
  assert.ok(match?.[1] !== undefined, 'SKILL.md starts with YAML frontmatter')
  return Object.fromEntries(
    match[1].split('\n').map((line) => {
      const colon = line.indexOf(':')
      return [line.slice(0, colon), line.slice(colon + 1).trim()]
    }),
  )
}

test('the committed SKILL.md is exactly what the generator writes', () => {
  assert.equal(repoFile('plugins/owned/skills/owned/SKILL.md'), renderSkill(ROUTE_TEMPLATES), 'run npm run build:skill')
})

test('the frontmatter follows the Agent Skills spec', () => {
  const fields = frontmatter(renderSkill(ROUTE_TEMPLATES))
  assert.equal(fields.name, 'owned')
  assert.match(fields.name ?? '', /^[a-z0-9]+(-[a-z0-9]+)*$/)
  assert.ok((fields.name ?? '').length <= 64)
  const description = fields.description ?? ''
  assert.ok(description.length > 0 && description.length <= 1024, `description is ${description.length} characters`)
  assert.match(description, /Use when/)
  assert.equal(fields.license, 'MIT')
})

test('the skill says when to reach for owned and how to start a project', () => {
  const skill = renderSkill(ROUTE_TEMPLATES)
  assert.match(skill, /## When to use it/)
  assert.match(skill, /npx owned init/)
  assert.match(skill, /owned\.config\.ts/)
  assert.ok(skill.split('\n').length < 500, 'SKILL.md stays under 500 lines')
})

test('the skill and AGENTS.md teach the same rules, templates and workflow', () => {
  const skill = renderSkill(ROUTE_TEMPLATES)
  const agents = renderAgentsMd(ROUTE_TEMPLATES)
  const guide = agents.slice(agents.indexOf('## How to work'))
  assert.ok(skill.endsWith(guide), 'the skill ends with the same guide AGENTS.md ships')
})

const manifest = JSON.parse(repoFile('package.json')) as { version: string; description: string }

test('the Claude Code plugin manifest matches the package', () => {
  const plugin = JSON.parse(repoFile('plugins/owned/.claude-plugin/plugin.json')) as Record<string, unknown>
  assert.equal(plugin.name, 'owned')
  assert.equal(plugin.version, manifest.version)
  assert.equal(plugin.license, 'MIT')
  assert.deepEqual(plugin.author, { name: 'Leonardo Velarde' })
  assert.equal(typeof plugin.description, 'string')
})

test('the repo is a Claude Code marketplace that lists the plugin from its own folder', () => {
  const marketplace = JSON.parse(repoFile('.claude-plugin/marketplace.json')) as {
    name: string
    owner: { name: string }
    plugins: Array<{ name: string; source: string; version: string; description: string; skills: string[] }>
  }
  assert.equal(marketplace.name, 'owned')
  assert.deepEqual(marketplace.owner, { name: 'Leonardo Velarde' })
  assert.deepEqual(
    marketplace.plugins.map((p) => [p.name, p.source, p.version]),
    [['owned', './plugins/owned', manifest.version]],
  )
  assert.deepEqual(marketplace.plugins[0]?.skills, ['./skills/owned'], 'the skills CLI finds plugin skills through this list')
})

test('the README tells every kind of tool how to install the skill', () => {
  const readme = repoFile('README.md')
  assert.ok(readme.includes('/plugin install owned --marketplace AguacateVelarde/owned'))
  assert.ok(readme.includes('/plugin marketplace add AguacateVelarde/owned'))
  assert.ok(readme.includes('npx skills add AguacateVelarde/owned --skill owned'))
})
