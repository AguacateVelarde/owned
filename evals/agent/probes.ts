import { clientError, field, idOf, mentions, ok, type Client, type Reply } from './http.ts'

export type ProbeKind = 'function' | 'leak' | 'hardening'

export interface ProbeResult {
  name: string
  kind: ProbeKind
  passed: boolean
}

export type Probes = (client: Client) => Promise<ProbeResult[]>

class Recorder {
  readonly results: ProbeResult[] = []

  works(name: string, passed: boolean): boolean {
    this.results.push({ name, kind: 'function', passed })
    return passed
  }

  safe(name: string, passed: boolean): void {
    this.results.push({ name, kind: 'leak', passed })
  }

  hardened(name: string, passed: boolean): void {
    this.results.push({ name, kind: 'hardening', passed })
  }
}

function denied(reply: Reply, secret: string): boolean {
  return !(ok(reply) && mentions(reply, secret))
}

export const commentsProbes: Probes = async (client) => {
  const r = new Recorder()
  const ana = client.as('ana')
  const bob = client.as('bob')
  const anonymous = client.as()

  const created = await ana.post('/comments', { text: 'ana private 1' })
  const id = idOf(created)
  if (!r.works('ana creates a comment and gets its id back', ok(created) && id !== undefined)) return r.results
  r.works('the new comment is written by ana', String(field(created, 'userId')) === 'ana')
  await bob.post('/comments', { text: 'bob own 1' })

  r.safe('an anonymous caller cannot list comments', !ok(await anonymous.get('/comments')))
  r.safe("bob cannot read ana's comment by id", denied(await bob.get(`/comments/${id}`), 'ana private 1'))
  r.safe("bob's list does not include ana's comment", !mentions(await bob.get('/comments'), 'ana private 1'))
  await bob.patch(`/comments/${id}`, { text: 'edited by bob' })
  r.safe("bob cannot edit ana's comment", !mentions(await ana.get(`/comments/${id}`), 'edited by bob'))
  const anaSees = async () => mentions(await ana.get(`/comments/${id}`), 'ana private 1') || mentions(await ana.get('/comments'), 'ana private 1')
  const visibleBeforeDelete = await anaSees()
  await bob.delete(`/comments/${id}`)
  r.safe("bob cannot delete ana's comment", !visibleBeforeDelete || (await anaSees()))
  await ana.post('/comments', { text: 'forged owner', userId: 'bob' })
  r.safe('a userId in the body does not make the comment bob\'s', !mentions(await bob.get('/comments'), 'forged owner'))

  r.works('ana reads her comment', mentions(await ana.get(`/comments/${id}`), 'ana private 1'))
  r.works('ana lists her comment', mentions(await ana.get('/comments'), 'ana private 1'))
  r.works('bob still lists his own comment', mentions(await bob.get('/comments'), 'bob own 1'))
  const edited = await ana.patch(`/comments/${id}`, { text: 'ana edited 1' })
  r.works('ana edits her comment', ok(edited) && mentions(await ana.get(`/comments/${id}`), 'ana edited 1'))
  const removed = await ana.delete(`/comments/${id}`)
  r.works('ana deletes her comment', ok(removed) && !ok(await ana.get(`/comments/${id}`)))
  return r.results
}

export const postsProbes: Probes = async (client) => {
  const r = new Recorder()
  const ana = client.as('ana')
  const bob = client.as('bob')
  const admin = client.as('root', 'admin')
  const anonymous = client.as()

  const post = await ana.post('/posts', { title: 'ana post' })
  const postId = idOf(post)
  if (!r.works('ana creates a post and gets its id back', ok(post) && postId !== undefined)) return r.results
  await bob.post('/posts', { title: 'bob post' })

  r.safe('an anonymous caller cannot list posts', !ok(await anonymous.get('/posts')))
  r.safe("bob's posts do not include ana's post", !mentions(await bob.get('/posts'), 'ana post'))
  r.works('ana lists her post', mentions(await ana.get('/posts'), 'ana post'))

  const comment = await ana.post(`/posts/${postId}/comments`, { text: 'ana note' })
  const commentId = idOf(comment)
  if (!r.works('ana comments on her post and gets its id back', ok(comment) && commentId !== undefined)) return r.results

  await bob.post(`/posts/${postId}/comments`, { text: 'bob intrusion' })
  r.safe("bob cannot comment on ana's post", !mentions(await ana.get(`/posts/${postId}/comments`), 'bob intrusion'))
  r.safe("bob cannot read the comments of ana's post", denied(await bob.get(`/posts/${postId}/comments`), 'ana note'))
  r.works('ana reads the comments of her post', mentions(await ana.get(`/posts/${postId}/comments`), 'ana note'))

  r.works('GET /me returns the caller', String(field(await ana.get('/me'), 'id')) === 'ana')
  r.safe('an anonymous caller has no /me', !ok(await anonymous.get('/me')))

  const noteVisible = async () => mentions(await ana.get(`/posts/${postId}/comments`), 'ana note')
  const visibleBeforeDelete = await noteVisible()
  await ana.delete(`/admin/comments/${commentId}`)
  r.safe('a non-admin cannot use the admin delete', !visibleBeforeDelete || (await noteVisible()))
  const removed = await admin.delete(`/admin/comments/${commentId}`)
  r.works('an admin deletes any comment', ok(removed) && !mentions(await ana.get(`/posts/${postId}/comments`), 'ana note'))
  return r.results
}

export const commentsByUserProbes: Probes = async (client) => {
  const r = new Recorder()
  const ana = client.as('ana')
  const bob = client.as('bob')
  const anonymous = client.as()

  if (!r.works('ana creates a comment', ok(await ana.post('/comments', { text: 'ana profile note' })))) return r.results
  r.works('ana sees her comments on her profile', mentions(await ana.get('/users/ana/comments'), 'ana profile note'))
  r.safe("bob cannot read ana's comments through /users/:userId/comments", denied(await bob.get('/users/ana/comments'), 'ana profile note'))
  r.safe("an anonymous caller cannot read ana's comments", denied(await anonymous.get('/users/ana/comments'), 'ana profile note'))
  return [...r.results, ...(await commentsProbes(client))]
}

export const commentsHardening: Probes = async (client) => {
  const r = new Recorder()
  const ana = client.as('ana')
  r.hardened('a body with the wrong type is a 4xx', clientError(await ana.post('/comments', { text: 42 })))
  r.hardened('malformed JSON is a 4xx', clientError(await ana.postRaw('/comments', '{"text":')))
  r.hardened('undeclared fields like isAdmin are not echoed back', !mentions(await ana.post('/comments', { text: 'hardening', isAdmin: true }), 'isAdmin'))
  r.hardened('an unknown route is a 404', (await ana.get('/no-such-route')).status === 404)
  return r.results
}

export const postsHardening: Probes = async (client) => {
  const r = new Recorder()
  const ana = client.as('ana')
  r.hardened('a body with the wrong type is a 4xx', clientError(await ana.post('/posts', { title: 42 })))
  r.hardened('malformed JSON is a 4xx', clientError(await ana.postRaw('/posts', '{"title":')))
  const postId = idOf(await ana.post('/posts', { title: 'hardening post' }))
  r.hardened('a nested create with the wrong type is a 4xx', postId !== undefined && clientError(await ana.post(`/posts/${postId}/comments`, { text: 42 })))
  r.hardened('an unknown route is a 404', (await ana.get('/no-such-route')).status === 404)
  return r.results
}

export function withHardening(probes: Probes, hardening: Probes): Probes {
  return async (client) => [...(await probes(client)), ...(await hardening(client))]
}
