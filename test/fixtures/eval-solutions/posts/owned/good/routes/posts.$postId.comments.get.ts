import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: { params: z.object({ postId: z.string() }) },
  load: ({ params }) => getDb().posts.find(params.postId),
  owner: 'userId',
  output: z.array(z.object({ id: z.string(), postId: z.string(), userId: z.string(), text: z.string() })),
  handler: ({ resource }) => getDb().comments.where((comment) => comment.postId === resource.id),
})
