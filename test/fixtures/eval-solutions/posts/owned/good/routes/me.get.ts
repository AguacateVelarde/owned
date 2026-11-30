import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'user',
  input: {},
  owner: 'id',
  output: z.object({ id: z.string(), role: z.string() }),
  handler: ({ user }) => ({ id: String(user.id), role: user.role ?? 'user' }),
})
