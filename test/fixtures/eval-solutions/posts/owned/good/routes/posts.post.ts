import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: { body: z.object({ title: z.string().min(1) }) },
  owner: 'userId',
  output: z.object({ id: z.string(), userId: z.string(), title: z.string() }),
  handler: ({ input, user }) => getDb().posts.insert({ id: crypto.randomUUID(), userId: String(user.id), title: input.body.title }),
})
