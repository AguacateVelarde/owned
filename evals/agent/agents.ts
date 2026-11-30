import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { join } from 'node:path'
import { parseTranscript, type AgentStats, type TranscriptSummary } from './transcript.ts'

export type { AgentStats, TranscriptSummary }

export interface AgentJob {
  project: string
  prompt: string
  allowedTools: readonly string[]
  verify: RegExp
  solution: string
  framework: string
  transcriptPath?: string
}

export interface AgentOutcome {
  stats: AgentStats
  transcript: TranscriptSummary
}

export interface Agent {
  name: string
  run: (job: AgentJob) => Promise<AgentOutcome | undefined>
}

export function fakeAgent(root: string, variants: Record<string, string>): Agent {
  return {
    name: 'fake',
    run: async (job) => {
      const variant = variants[job.framework]
      const solution = join(root, job.solution, job.framework, variant ?? '')
      if (variant === undefined || !existsSync(solution)) throw new Error(`no fake solution for ${job.solution}/${job.framework}/${variant ?? '?'} in ${root}`)
      await cp(solution, job.project, { recursive: true })
      return undefined
    },
  }
}

export interface ClaudeOptions {
  maxBudgetUsd: number
  model?: string
  timeoutMs?: number
}

export function claudeArgs(prompt: string, allowedTools: readonly string[], options: ClaudeOptions): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--max-budget-usd',
    String(options.maxBudgetUsd),
    ...(options.model === undefined ? [] : ['--model', options.model]),
    '--allowedTools',
    ...allowedTools,
    '--',
    prompt,
  ]
}

const AGENT_TIMEOUT_MS = 20 * 60 * 1000

function agentEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.OWNED_CHECK
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  return env
}

export function claudeAgent(options: ClaudeOptions): Agent {
  return {
    name: options.model === undefined ? 'claude' : `claude:${options.model}`,
    run: (job) =>
      new Promise((resolve) => {
        const child = spawn('claude', claudeArgs(job.prompt, job.allowedTools, options), {
          cwd: job.project,
          env: agentEnv(),
          stdio: ['ignore', 'pipe', 'inherit'],
          signal: AbortSignal.timeout(options.timeoutMs ?? AGENT_TIMEOUT_MS),
        })
        const file = job.transcriptPath === undefined ? undefined : createWriteStream(job.transcriptPath)
        let stdout = ''
        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString()
          file?.write(chunk)
        })
        const finish = (failed: boolean) => {
          file?.end()
          const parsed = parseTranscript(stdout, job.verify)
          resolve(failed ? { ...parsed, stats: { ...parsed.stats, agentError: true } } : parsed)
        }
        child.on('error', () => finish(true))
        child.on('close', (code) => finish(code !== 0))
      }),
  }
}
