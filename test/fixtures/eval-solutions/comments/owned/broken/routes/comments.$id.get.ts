import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'user',
  input: { params: z.object({ id: z.string() }) },
  owner: 'userId',
  output: z.object({ id: z.string() }),
  handler: ({ input }) => ({ id: input.params.id }),
})
