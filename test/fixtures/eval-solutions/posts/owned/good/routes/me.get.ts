import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'user',
  input: {},
  output: z.object({ id: z.string(), role: z.string() }),
  unsafe: { noOwner: 'returns only the caller, taken from the authenticated user' },
  handler: ({ user }) => ({ id: String(user.id), role: user.role ?? 'user' }),
})
