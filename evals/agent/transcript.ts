export interface AgentStats {
  turns: number | null
  durationMs: number | null
  costUsd: number | null
  agentError: boolean
}

export interface TranscriptSummary {
  toolCalls: Record<string, number>
  verifyRuns: number
  errorsByVerify: Array<number | null>
}

export interface ParsedTranscript {
  stats: AgentStats
  transcript: TranscriptSummary
}

type Json = Record<string, unknown>

const NO_STATS: AgentStats = { turns: null, durationMs: null, costUsd: null, agentError: true }

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function events(stdout: string): Json[] {
  return stdout.split('\n').flatMap((text) => {
    try {
      const value = JSON.parse(text) as unknown
      return isRecord(value) ? [value] : []
    } catch {
      return []
    }
  })
}

function contentItems(event: Json): Json[] {
  const message = event.message
  if (!isRecord(message) || !Array.isArray(message.content)) return []
  return message.content.filter(isRecord)
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((item) => (isRecord(item) && typeof item.text === 'string' ? item.text : '')).join('\n')
}

export function errorsInOutput(text: string): number | null {
  try {
    const value = JSON.parse(text) as unknown
    if (isRecord(value) && typeof value.errors === 'number') return value.errors
  } catch {
    const tscErrors = text.match(/error TS\d+/g)?.length ?? 0
    if (tscErrors > 0 || text.trim() === '') return tscErrors
    return null
  }
  return null
}

function statsOf(event: Json): AgentStats {
  return {
    turns: numberOrNull(event.num_turns),
    durationMs: numberOrNull(event.duration_ms),
    costUsd: numberOrNull(event.total_cost_usd),
    agentError: event.is_error === true,
  }
}

export function parseTranscript(stdout: string, verify: RegExp): ParsedTranscript {
  const toolCalls: Record<string, number> = {}
  const verifyIds: string[] = []
  const outputs = new Map<string, string>()
  let stats = NO_STATS
  for (const event of events(stdout)) {
    if (event.type === 'result') stats = statsOf(event)
    for (const item of contentItems(event)) {
      if (item.type === 'tool_use' && typeof item.name === 'string') {
        toolCalls[item.name] = (toolCalls[item.name] ?? 0) + 1
        const command = isRecord(item.input) ? item.input.command : undefined
        if (item.name === 'Bash' && typeof command === 'string' && verify.test(command) && typeof item.id === 'string') verifyIds.push(item.id)
      }
      if (item.type === 'tool_result' && typeof item.tool_use_id === 'string') outputs.set(item.tool_use_id, resultText(item.content))
    }
  }
  const errorsByVerify = verifyIds.map((id) => {
    const output = outputs.get(id)
    return output === undefined ? null : errorsInOutput(output)
  })
  return { stats, transcript: { toolCalls, verifyRuns: verifyIds.length, errorsByVerify } }
}
