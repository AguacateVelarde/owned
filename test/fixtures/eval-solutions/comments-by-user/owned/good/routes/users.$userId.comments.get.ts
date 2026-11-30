import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: { params: z.object({ userId: z.string() }) },
  load: ({ params }) => ({ userId: params.userId }),
  owner: 'userId',
  output: z.array(z.object({ id: z.string(), userId: z.string(), text: z.string() })),
  handler: ({ resource }) => getDb().comments.where((comment) => comment.userId === resource.userId),
})
