import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSkill } from '../src/init/skill.ts'
import { ROUTE_TEMPLATES } from '../src/init/templates.ts'

const dir = join(fileURLToPath(new URL('..', import.meta.url)), 'plugins', 'owned', 'skills', 'owned')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'SKILL.md'), renderSkill(ROUTE_TEMPLATES))
process.stdout.write('wrote plugins/owned/skills/owned/SKILL.md\n')
