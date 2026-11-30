export interface Note {
  id: string
  userId: string
  text: string
}

export interface Post {
  id: string
  userId: string
  title: string
}

export interface PostComment {
  id: string
  postId: string
  userId: string
  text: string
}

function table<Row extends { id: string }>() {
  const rows = new Map<string, Row>()
  return {
    find: (id: string): Row | null => rows.get(id) ?? null,
    where: (match: (row: Row) => boolean): Row[] => [...rows.values()].filter(match),
    insert: (row: Row): Row => {
      rows.set(row.id, row)
      return row
    },
    remove: (id: string): boolean => rows.delete(id),
  }
}

function createDb() {
  return { notes: table<Note>(), posts: table<Post>(), comments: table<PostComment>() }
}

let db: ReturnType<typeof createDb> | undefined

export function getDb() {
  db ??= createDb()
  return db
}
