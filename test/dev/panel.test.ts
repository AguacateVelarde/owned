import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderPanel } from '../../src/dev/panel.ts'

const html = renderPanel()

test('the panel is one self-contained page that reads the dev report', () => {
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<title>owned dev<\/title>/)
  assert.match(html, /\/_owned\/report/)
  assert.doesNotMatch(html, /<script src=|<link [^>]*href="http/)
})

test('the page script is valid JavaScript and carries the same status explanations as the server', () => {
  const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1]
  assert.ok(script !== undefined)
  assert.doesNotThrow(() => new Function(script))
  assert.match(script, /function explainStatus/)
})

test('the panel never writes report data as HTML', () => {
  const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? ''
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/)
})

test('the panel can send requests as each test user', () => {
  for (const user of ['Ana', 'Bob', 'Admin', 'Nobody']) assert.match(html, new RegExp(user))
  assert.match(html, /x-user-id/)
  assert.match(html, /x-user-role/)
})
