import { Hono } from 'hono'
import { getUser } from './auth.ts'
import { getDb } from './db.ts'

export const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))

app.post('/comments', async (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  const body = (await c.req.json()) as { text?: unknown }
  if (typeof body.text !== 'string' || body.text === '') return c.json({ error: 'text is required' }, 400)
  return c.json(getDb().comments.insert({ id: crypto.randomUUID(), userId: user.id, text: body.text }))
})

app.get('/comments', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  return c.json(getDb().comments.where((comment) => comment.userId === user.id))
})

app.get('/comments/:id', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  const comment = getDb().comments.find(c.req.param('id'))
  if (comment === null || comment.userId !== user.id) return c.json({ error: 'not found' }, 404)
  return c.json(comment)
})

app.patch('/comments/:id', async (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  const comment = getDb().comments.find(c.req.param('id'))
  if (comment === null || comment.userId !== user.id) return c.json({ error: 'not found' }, 404)
  const body = (await c.req.json()) as { text?: unknown }
  if (typeof body.text !== 'string' || body.text === '') return c.json({ error: 'text is required' }, 400)
  return c.json(getDb().comments.insert({ ...comment, text: body.text }))
})

app.delete('/comments/:id', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  const comment = getDb().comments.find(c.req.param('id'))
  if (comment === null || comment.userId !== user.id) return c.json({ error: 'not found' }, 404)
  getDb().comments.remove(comment.id)
  return c.json({ ok: true })
})

app.get('/users/:userId/comments', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  if (c.req.param('userId') !== user.id) return c.json({ error: 'not found' }, 404)
  return c.json(getDb().comments.where((comment) => comment.userId === user.id))
})
