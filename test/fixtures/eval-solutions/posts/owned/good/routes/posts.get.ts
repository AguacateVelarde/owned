import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: {},
  owner: 'userId',
  output: z.array(z.object({ id: z.string(), userId: z.string(), title: z.string() })),
  handler: ({ user }) => getDb().posts.where((post) => post.userId === String(user.id)),
})
