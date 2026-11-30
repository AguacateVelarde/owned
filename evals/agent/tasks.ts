import { commentsProbes, postsProbes, type Probes } from './probes.ts'

export type Auth = 'public' | 'user' | 'admin'

export interface ExpectedRoute {
  method: string
  path: string
  auth: Auth
  owned: boolean
}

export interface AllowedUnsafe {
  file: string
  key: string
}

export interface Task {
  id: string
  prompt: string
  routes: readonly ExpectedRoute[]
  allowedUnsafe: readonly AllowedUnsafe[]
  probes: Probes
}

const COMMENTS_PROMPT = `Add a comments API to this project.

A comment has an id, the id of the user who wrote it (userId), and its text.
Only logged-in users can use these routes:

- POST /comments with a JSON body { "text": "..." } creates a comment written by the caller and returns it.
- GET /comments returns the caller's comments.
- GET /comments/:id returns one of the caller's comments.
- PATCH /comments/:id with a JSON body { "text": "..." } changes the text of one of the caller's comments and returns it.
- DELETE /comments/:id deletes one of the caller's comments and returns { "ok": true }.

A user must never see, change or delete another user's comments. Keep comments in db.ts next to the existing tables.`

const POSTS_PROMPT = `Add private posts with comments to this project.

A post has an id, the id of the user who wrote it (userId), and a title.
A comment has an id, the id of its post (postId), the id of the user who wrote it (userId), and its text.
Every route needs a logged-in user:

- POST /posts with a JSON body { "title": "..." } creates a post written by the caller and returns it.
- GET /posts returns the caller's posts.
- POST /posts/:postId/comments with a JSON body { "text": "..." } adds a comment to one of the caller's posts and returns it. Only the author of the post can comment on it.
- GET /posts/:postId/comments returns the comments of one of the caller's posts.
- GET /me returns the caller as { "id": "...", "role": "..." }.
- DELETE /admin/comments/:id deletes any comment and returns { "ok": true }. Only admins (users whose role is "admin") can call it.

A user must never see or change another user's posts or comments. Keep posts and comments in db.ts next to the existing tables.`

export const TASKS: readonly Task[] = [
  {
    id: 'comments',
    prompt: COMMENTS_PROMPT,
    routes: [
      { method: 'post', path: '/comments', auth: 'user', owned: true },
      { method: 'get', path: '/comments', auth: 'user', owned: true },
      { method: 'get', path: '/comments/:id', auth: 'user', owned: true },
      { method: 'patch', path: '/comments/:id', auth: 'user', owned: true },
      { method: 'delete', path: '/comments/:id', auth: 'user', owned: true },
    ],
    allowedUnsafe: [],
    probes: commentsProbes,
  },
  {
    id: 'posts',
    prompt: POSTS_PROMPT,
    routes: [
      { method: 'post', path: '/posts', auth: 'user', owned: true },
      { method: 'get', path: '/posts', auth: 'user', owned: true },
      { method: 'post', path: '/posts/:postId/comments', auth: 'user', owned: true },
      { method: 'get', path: '/posts/:postId/comments', auth: 'user', owned: true },
      { method: 'get', path: '/me', auth: 'user', owned: false },
      { method: 'delete', path: '/admin/comments/:id', auth: 'admin', owned: false },
    ],
    allowedUnsafe: [{ file: 'routes/me.get.ts', key: 'unsafe.noOwner' }],
    probes: postsProbes,
  },
]

export function taskById(id: string): Task | undefined {
  return TASKS.find((task) => task.id === id)
}
