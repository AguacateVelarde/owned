import { checkProject, createHonoProject, createProject, filesImportingZod, OWNED_BIN, touchedFiles, type CheckJson } from './project.ts'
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

export const OWNED: Framework = {
  id: 'owned',
  allowedTools: [...FILE_TOOLS, 'Bash(npx owned check:*)'],
  verify: /owned check/,
  createProject,
  compliance: (project, task) => {
    const report = checkProject(project)
    const touched = touchedFiles(project)
    return {
      reasons: scoreOwned(task, { report, touched, zodImports: filesImportingZod(project) }),
      check: { errors: report.errors, warnings: report.warnings, unsafeCount: report.unsafeCount },
      violations: report.violations,
      touched,
    }
  },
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
