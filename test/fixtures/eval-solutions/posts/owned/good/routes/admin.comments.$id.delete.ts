import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'admin',
  input: { params: z.object({ id: z.string() }) },
  load: ({ params }) => getDb().comments.find(params.id),
  output: z.object({ ok: z.literal(true) }),
  handler: ({ resource }) => {
    getDb().comments.remove(resource.id)
    return { ok: true as const }
  },
})
