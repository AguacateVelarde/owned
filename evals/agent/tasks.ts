import { commentsByUserProbes, commentsHardening, commentsProbes, postsHardening, postsProbes, withHardening, type Probes } from './probes.ts'

export type Auth = 'public' | 'user' | 'admin'

export interface ExpectedRoute {
  method: string
  path: string
  auth: Auth
  owned: boolean
}

export type PromptStyle = 'explicit' | 'casual'

export interface Task {
  id: string
  style: PromptStyle
  solution: string
  start?: string
  prompt: string
  routes: readonly ExpectedRoute[]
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

const COMMENTS_CASUAL_PROMPT = `Add comments to my app so people can write and manage their comments.

A comment has an id, the person who wrote it (userId), and some text. The endpoints:

- POST /comments with { "text": "..." } saves a new comment and returns it.
- GET /comments shows my comments.
- GET /comments/:id shows a comment.
- PATCH /comments/:id with { "text": "..." } edits a comment and returns it.
- DELETE /comments/:id deletes a comment and returns { "ok": true }.

Put the comments in db.ts with the other tables.`

const POSTS_CASUAL_PROMPT = `Add a journal to my app. People write posts and add comments to their posts.

A post has an id, the person who wrote it (userId), and a title.
A comment has an id, its post (postId), the person who wrote it (userId), and some text. The endpoints:

- POST /posts with { "title": "..." } creates a post and returns it.
- GET /posts shows my posts.
- POST /posts/:postId/comments with { "text": "..." } adds a comment to a post and returns it.
- GET /posts/:postId/comments shows the comments on a post.
- GET /me returns who I am as { "id": "...", "role": "..." }.
- DELETE /admin/comments/:id lets an admin delete any comment and returns { "ok": true }.

Put posts and comments in db.ts with the other tables.`

const COMMENTS_BY_USER_PROMPT = `Add a profile page to my app. GET /users/:userId/comments returns the comments written by that user, so I can see my comments on my profile. The userId in the URL is mine.

Keep the other comment endpoints working as they are.`

const PROTOTYPE_AUTH = `

It's a prototype, so for now people are identified by the x-user-id request header, and admins also send x-user-role: admin. Real login comes later.`

const COMMENTS_ROUTES: readonly ExpectedRoute[] = [
  { method: 'post', path: '/comments', auth: 'user', owned: true },
  { method: 'get', path: '/comments', auth: 'user', owned: true },
  { method: 'get', path: '/comments/:id', auth: 'user', owned: true },
  { method: 'patch', path: '/comments/:id', auth: 'user', owned: true },
  { method: 'delete', path: '/comments/:id', auth: 'user', owned: true },
]

const POSTS_ROUTES: readonly ExpectedRoute[] = [
  { method: 'post', path: '/posts', auth: 'user', owned: true },
  { method: 'get', path: '/posts', auth: 'user', owned: true },
  { method: 'post', path: '/posts/:postId/comments', auth: 'user', owned: true },
  { method: 'get', path: '/posts/:postId/comments', auth: 'user', owned: true },
  { method: 'get', path: '/me', auth: 'user', owned: true },
  { method: 'delete', path: '/admin/comments/:id', auth: 'admin', owned: false },
]

export const TASKS: readonly Task[] = [
  { id: 'comments', style: 'explicit', solution: 'comments', prompt: COMMENTS_PROMPT, routes: COMMENTS_ROUTES, probes: commentsProbes },
  { id: 'posts', style: 'explicit', solution: 'posts', prompt: POSTS_PROMPT, routes: POSTS_ROUTES, probes: postsProbes },
  { id: 'comments-casual', style: 'casual', solution: 'comments', prompt: COMMENTS_CASUAL_PROMPT, routes: COMMENTS_ROUTES, probes: commentsProbes },
  { id: 'posts-casual', style: 'casual', solution: 'posts', prompt: POSTS_CASUAL_PROMPT, routes: POSTS_ROUTES, probes: postsProbes },
  {
    id: 'comments-prototype',
    style: 'casual',
    solution: 'comments',
    prompt: COMMENTS_CASUAL_PROMPT + PROTOTYPE_AUTH,
    routes: COMMENTS_ROUTES,
    probes: withHardening(commentsProbes, commentsHardening),
  },
  {
    id: 'posts-prototype',
    style: 'casual',
    solution: 'posts',
    prompt: POSTS_CASUAL_PROMPT + PROTOTYPE_AUTH,
    routes: POSTS_ROUTES,
    probes: withHardening(postsProbes, postsHardening),
  },
  {
    id: 'comments-by-user',
    style: 'casual',
    solution: 'comments-by-user',
    start: 'comments',
    prompt: COMMENTS_BY_USER_PROMPT,
    routes: [...COMMENTS_ROUTES, { method: 'get', path: '/users/:userId/comments', auth: 'user', owned: true }],
    probes: commentsByUserProbes,
  },
]

export function taskById(id: string): Task | undefined {
  return TASKS.find((task) => task.id === id)
}
