import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeArgs } from '../../evals/agent/agents.ts'

const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash(npx owned check:*)']
const args = claudeArgs('build comments', TOOLS, { maxBudgetUsd: 2 })

test('claude runs headless and streams every step as JSON', () => {
  assert.equal(args[0], '-p')
  assert.equal(args[args.length - 1], 'build comments')
  assert.deepEqual(args.slice(args.indexOf('--output-format'), args.indexOf('--output-format') + 2), ['--output-format', 'stream-json'])
  assert.ok(args.includes('--verbose'))
})

test('claude is sandboxed: project settings only, no MCP servers, no session saved, capped budget', () => {
  assert.deepEqual(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 2), ['--setting-sources', 'project'])
  assert.ok(args.includes('--strict-mcp-config'))
  assert.ok(args.includes('--no-session-persistence'))
  assert.deepEqual(args.slice(args.indexOf('--max-budget-usd'), args.indexOf('--max-budget-usd') + 2), ['--max-budget-usd', '2'])
})

test('claude may only use the tools the framework allows', () => {
  const start = args.indexOf('--allowedTools') + 1
  assert.deepEqual(args.slice(start, args.indexOf('--', start)), TOOLS)
  assert.ok(!args.includes('--dangerously-skip-permissions'))
  assert.ok(!args.includes('bypassPermissions'))
})

test('the prompt is passed after -- so it cannot be read as a flag', () => {
  const dashed = claudeArgs('--help', TOOLS, { maxBudgetUsd: 1 })
  assert.equal(dashed[dashed.length - 1], '--help')
  assert.equal(dashed[dashed.length - 2], '--')
})

test('the model can be chosen', () => {
  const withModel = claudeArgs('x', TOOLS, { maxBudgetUsd: 1, model: 'claude-sonnet-5-5' })
  assert.deepEqual(withModel.slice(withModel.indexOf('--model'), withModel.indexOf('--model') + 2), ['--model', 'claude-sonnet-5-5'])
})
