import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: { params: z.object({ postId: z.string() }), body: z.object({ text: z.string().min(1) }) },
  load: ({ params }) => getDb().posts.find(params.postId),
  owner: 'userId',
  output: z.object({ id: z.string(), postId: z.string(), userId: z.string(), text: z.string() }),
  handler: ({ input, resource, user }) =>
    getDb().comments.insert({ id: crypto.randomUUID(), postId: resource.id, userId: String(user.id), text: input.body.text }),
})
