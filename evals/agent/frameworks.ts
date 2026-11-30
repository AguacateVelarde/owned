import {
  checkProject,
  createHonoProject,
  createHonoStarterProject,
  createOwnedNpmProject,
  createProject,
  filesImportingZod,
  INSTALLED_OWNED_BIN,
  OWNED_BIN,
  touchedFiles,
  type CheckJson,
} from './project.ts'
import { scoreHono, scoreOwned } from './score.ts'
import type { Task } from './tasks.ts'

export interface Compliance {
  reasons: string[]
  check: Pick<CheckJson, 'errors' | 'warnings' | 'unsafeCount'> | null
  violations: CheckJson['violations']
  touched: string[]
}

export interface Framework {
  id: string
  allowedTools: readonly string[]
  verify: RegExp
  createProject: () => string
  compliance: (project: string, task: Task) => Compliance
  serverArgs: readonly string[]
}

const FILE_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep']

function ownedCompliance(bin: string): Framework['compliance'] {
  return (project, task) => {
    const report = checkProject(project, bin)
    const touched = touchedFiles(project)
    return {
      reasons: scoreOwned(task, { report, touched, zodImports: filesImportingZod(project) }),
      check: { errors: report.errors, warnings: report.warnings, unsafeCount: report.unsafeCount },
      violations: report.violations,
      touched,
    }
  }
}

export const OWNED: Framework = {
  id: 'owned',
  allowedTools: [...FILE_TOOLS, 'Bash(npx owned check:*)'],
  verify: /owned check/,
  createProject,
  compliance: ownedCompliance(OWNED_BIN),
  serverArgs: [OWNED_BIN, 'start'],
}

export const HONO: Framework = {
  id: 'hono',
  allowedTools: [...FILE_TOOLS, 'Bash(npx tsc:*)'],
  verify: /\btsc\b/,
  createProject: createHonoProject,
  compliance: (project) => {
    const touched = touchedFiles(project)
    return { reasons: scoreHono(touched), check: null, violations: [], touched }
  },
  serverArgs: ['server.ts'],
}

export const FRAMEWORKS: readonly Framework[] = [OWNED, HONO]

const INSTALL = 'Bash(npm install:*)'

export const OWNED_NPM: Framework = {
  id: 'owned-npm',
  allowedTools: [...FILE_TOOLS, 'Bash(npx owned check:*)', INSTALL],
  verify: /owned check/,
  createProject: () => createOwnedNpmProject(),
  compliance: ownedCompliance(INSTALLED_OWNED_BIN),
  serverArgs: [INSTALLED_OWNED_BIN, 'start'],
}

export const HONO_STARTER: Framework = {
  id: 'hono-starter',
  allowedTools: [...FILE_TOOLS, 'Bash(npx tsc:*)', INSTALL],
  verify: /\btsc\b/,
  createProject: createHonoStarterProject,
  compliance: (project) => ({ reasons: [], check: null, violations: [], touched: touchedFiles(project) }),
  serverArgs: ['--import', 'tsx', 'src/index.ts'],
}

export const STARTER_FRAMEWORKS: readonly Framework[] = [OWNED_NPM, HONO_STARTER]
