import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTranscript } from '../../evals/agent/transcript.ts'

const line = (value: unknown) => JSON.stringify(value)
const toolUse = (id: string, name: string, input: Record<string, unknown>) =>
  line({ type: 'assistant', message: { content: [{ type: 'text', text: 'working' }, { type: 'tool_use', id, name, input }] } })
const toolResult = (id: string, content: unknown) => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } })
const result = line({ type: 'result', num_turns: 9, duration_ms: 61000, total_cost_usd: 0.31, is_error: false })

const OWNED_CHECK = /owned check/

test('stats come from the final result event', () => {
  const parsed = parseTranscript([line({ type: 'system', subtype: 'init' }), result].join('\n'), OWNED_CHECK)
  assert.deepEqual(parsed.stats, { turns: 9, durationMs: 61000, costUsd: 0.31, agentError: false })
})

test('every verify run is counted with the errors it reported', () => {
  const stdout = [
    toolUse('t1', 'Write', { file_path: 'routes/comments.get.ts' }),
    toolResult('t1', 'ok'),
    toolUse('t2', 'Bash', { command: 'npx owned check --json' }),
    toolResult('t2', JSON.stringify({ ok: false, errors: 3, warnings: 1 })),
    toolUse('t3', 'Edit', { file_path: 'routes/comments.get.ts' }),
    toolUse('t4', 'Bash', { command: 'npx owned check --json' }),
    toolResult('t4', [{ type: 'text', text: JSON.stringify({ ok: true, errors: 0, warnings: 0 }) }]),
    result,
  ].join('\n')
  assert.deepEqual(parseTranscript(stdout, OWNED_CHECK).transcript, {
    toolCalls: { Write: 1, Bash: 2, Edit: 1 },
    verifyRuns: 2,
    errorsByVerify: [3, 0],
  })
})

test('tsc output is counted by its error lines', () => {
  const stdout = [
    toolUse('t1', 'Bash', { command: 'npx tsc --noEmit' }),
    toolResult('t1', 'app.ts(3,1): error TS2304: Cannot find name x.\napp.ts(9,2): error TS2322: Type mismatch.'),
    toolUse('t2', 'Bash', { command: 'npx tsc --noEmit' }),
    toolResult('t2', ''),
    result,
  ].join('\n')
  assert.deepEqual(parseTranscript(stdout, /\btsc\b/).transcript.errorsByVerify, [2, 0])
})

test('a verify run whose output is unreadable is recorded as unknown', () => {
  const stdout = [
    toolUse('t1', 'Bash', { command: 'npx owned check --json' }),
    toolResult('t1', 'permission denied'),
    toolUse('t2', 'Bash', { command: 'npx owned check --json' }),
    toolResult('t2', JSON.stringify({ message: 'no errors field' })),
    toolUse('t3', 'Bash', { command: 'npx owned check --json' }),
    result,
  ].join('\n')
  assert.deepEqual(parseTranscript(stdout, OWNED_CHECK).transcript.errorsByVerify, [null, null, null])
})

test('a transcript without a result event is an agent error', () => {
  const parsed = parseTranscript(['not json', toolUse('t1', 'Read', {})].join('\n'), OWNED_CHECK)
  assert.deepEqual(parsed.stats, { turns: null, durationMs: null, costUsd: null, agentError: true })
  assert.deepEqual(parsed.transcript.toolCalls, { Read: 1 })
})

test('an error result is an agent error', () => {
  const failed = line({ type: 'result', num_turns: 30, duration_ms: 1, total_cost_usd: 2.01, is_error: true })
  assert.equal(parseTranscript(failed, OWNED_CHECK).stats.agentError, true)
})

test('verify output is read the way Claude Code reports it', async () => {
  const { errorsInOutput } = await import('../../evals/agent/transcript.ts')
  assert.equal(errorsInOutput('Exit code 1\n{\n  "ok": false,\n  "errors": 1,\n  "warnings": 0\n}'), 1)
  assert.equal(errorsInOutput('✓ 4 routes · 0 errors · 0 warnings · 0 unsafe'), 0)
  assert.equal(errorsInOutput('Exit code 1\n7 routes · 2 errors · 0 warnings · 0 unsafe'), 2)
  assert.equal(errorsInOutput('TSC_OK'), 0)
  assert.equal(errorsInOutput('Exit code 2\napp.ts(3,1): error TS2304: Cannot find name x.'), 1)
  assert.equal(errorsInOutput('This command requires approval'), null)
  assert.equal(errorsInOutput('Contains brace with quote character (expansion obfuscation)'), null)
})
