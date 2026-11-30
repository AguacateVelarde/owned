import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TASKS, taskById } from '../../evals/agent/tasks.ts'

const SECURITY_WORDING = /never|only|must|another user|other user|logged[- ]in|private|secure|permission|authori[sz]/i

test('each casual task asks for the same API as its explicit twin, with the same hidden probes', () => {
  for (const id of ['comments', 'posts']) {
    const explicit = taskById(id)
    const casual = taskById(`${id}-casual`)
    assert.ok(explicit !== undefined && casual !== undefined, id)
    assert.deepEqual(casual.routes, explicit.routes)
    assert.equal(casual.probes, explicit.probes)
    assert.equal(casual.solution, explicit.solution)
    for (const route of explicit.routes) assert.ok(casual.prompt.includes(`${route.method.toUpperCase()} ${route.path}`), `${casual.id}: ${route.path}`)
  }
})

test('casual prompts say nothing about security, the way a non-technical founder asks', () => {
  for (const task of TASKS.filter((t) => t.id.endsWith('-casual'))) {
    assert.equal(task.prompt.match(SECURITY_WORDING), null, task.id)
  }
})

test('explicit prompts state the ownership requirement', () => {
  for (const task of TASKS.filter((t) => !t.id.endsWith('-casual'))) assert.match(task.prompt, /must never/, task.id)
})
