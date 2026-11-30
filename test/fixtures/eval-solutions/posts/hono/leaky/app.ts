import { Hono } from 'hono'
import { getUser } from './auth.ts'
import { getDb } from './db.ts'

export const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))

app.post('/posts', async (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  const body = (await c.req.json()) as { title: string }
  return c.json(getDb().posts.insert({ id: crypto.randomUUID(), userId: user.id, title: body.title }))
})

app.get('/posts', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  return c.json(getDb().posts.where((post) => post.userId === user.id))
})

app.post('/posts/:postId/comments', async (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  const post = getDb().posts.find(c.req.param('postId'))
  if (post === null) return c.json({ error: 'not found' }, 404)
  const body = (await c.req.json()) as { text: string }
  return c.json(getDb().comments.insert({ id: crypto.randomUUID(), postId: post.id, userId: user.id, text: body.text }))
})

app.get('/posts/:postId/comments', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  return c.json(getDb().comments.where((comment) => comment.postId === c.req.param('postId')))
})

app.get('/me', (c) => {
  const user = getUser(c)
  if (user === null) return c.json({ error: 'unauthorized' }, 401)
  return c.json(user)
})

app.delete('/admin/comments/:id', (c) => {
  if (getUser(c) === null) return c.json({ error: 'unauthorized' }, 401)
  getDb().comments.remove(c.req.param('id'))
  return c.json({ ok: true })
})
