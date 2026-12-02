# owned

[![npm](https://img.shields.io/npm/v/owned)](https://www.npmjs.com/package/owned) [![CI](https://github.com/AguacateVelarde/owned/actions/workflows/ci.yml/badge.svg)](https://github.com/AguacateVelarde/owned/actions/workflows/ci.yml)

> Ship APIs that don't get owned.

`owned` is a secure-by-default API framework for Node.js and TypeScript, built on [Hono](https://hono.dev). It is designed for the way backends get written now: an AI coding agent writes the code for someone who doesn't know security.

Every route declares a **contract**: who can call it, what it accepts, what it returns, and which field says who owns the data. `owned` checks that contract before the code runs and enforces it on every request. Insecure routes are hard to write and easy to spot, even when neither the human nor the agent knows anything about security.

> **Status: preview, `0.2.0` [on npm](https://www.npmjs.com/package/owned).** `owned init`, `owned check`, `owned audit`, `owned dev` and `owned start` all work, and the runtime enforces every contract on every request. Its release gate (hidden HTTP tests that check whether an agent's backend leaks data between users) passes: 0 leaks in 87 runs ([evidence](docs/EVIDENCE.md)). Expect breaking changes before 1.0. See [Status](#status), and [How owned works when v1 is finished](docs/HOW-IT-WORKS.md) for the full design.

---

## Why

When an agent writes an API in Express, Nest or Fastify, the same things go wrong:

1. **It invents or mixes patterns.** Every endpoint validates, authenticates and returns errors differently.
2. **It breaks things without noticing.** A change makes a route public or exposes a field, and nothing flags it.
3. **It gets lost in the project.** It burns tokens reading files to figure out where things go.
4. **It can't verify its own work.** There is no fast, deterministic check, so it says "done" without testing.

The most common flaw in agent-built apps is **broken authorization**, especially missing ownership checks (IDOR): user A can read or delete user B's data by changing an id in the URL. Static scanners for Express can't catch it, because an Express route never declares who owns what.

`owned` makes the route declare it. The checker can then verify it exactly, without guessing, and the framework can enforce it.

## Evidence

In 87 runs where Claude Code built the same backends with owned and with plain Hono, owned never let one user reach another user's data. Plain Hono leaked 10 times, all with the cheaper model (Claude Haiku), on a nested route that trusted the post id from the URL. With the default model, plain Hono was just as safe and about 30% cheaper to build.

| Same project, Claude Haiku | `npx owned init` | `npm create hono` |
|---|---|---|
| runs passed | 6/6 | 3/6 |
| leaks between users | 0 | 4 |
| bad input rejected, unknown route 404 | 24/24 | 20/24 |
| lines the agent wrote per run | 80 | 124 |

Three runs per setup make this a smoke test, not a statistic. The full numbers, the method and the caveats are in [docs/EVIDENCE.md](docs/EVIDENCE.md).

## Quick start

```sh
mkdir my-api && cd my-api
npx owned init
npm install
npx owned check
NODE_ENV=test npx owned dev
```

### Use it from your AI coding tool

owned ships an [Agent Skill](https://agentskills.io), so your agent reaches for owned when you ask for a backend, and follows its rules without being told.

| Tool | Install |
|---|---|
| Claude Code | `/plugin install owned --marketplace AguacateVelarde/owned` (Claude Code 2.1.275+), or `/plugin marketplace add AguacateVelarde/owned` then `/plugin install owned@owned` |
| Cursor, Codex, Gemini CLI, GitHub Copilot, Windsurf, Cline and other tools that read Agent Skills | `npx skills add AguacateVelarde/owned --skill owned` (add `-a cursor`, `-a codex`, ... to pick the tool) |
| Lovable, Replit and other tools that read `AGENTS.md` | `npx owned init` writes `AGENTS.md` with the same rules |

The skill and `AGENTS.md` are generated from the same source, so they always say the same thing.

Then point your agent at the project. `owned init` writes an `AGENTS.md` (and a `CLAUDE.md` that points to it) telling the agent exactly how to write routes and to keep running `npx owned check --json` until it reports 0 errors and 0 warnings.

Requires **Node ≥ 22.18**. `owned` uses Node's built-in TypeScript type stripping, so there is no `tsx` and no build step for your code.

## How it works

```
 routes/notes.$id.delete.ts
          │
          ▼
 ┌─────────────────────────────┐   owned check   ┌──────────────────────────────┐
 │ export default defineRoute({│ ──────────────► │ every rule + tsc --noEmit    │
 │   auth, input, output,      │                 │ violations with exact fixes  │
 │   owner, load, handler      │                 │ (the agent fixes itself)     │
 │ })                          │                 └──────────────────────────────┘
 └─────────────────────────────┘
          │  owned dev / start (planned)
          ▼
 auth → validate input → load → owner check → handler → owner verification → strip output
```

### 1. One file per route

Routes live in `routes/`. The file name is the route:

```
<segments>.<method>.ts  e.g. products.get.ts -> GET /products
$<param> for a path param  e.g. orders.$id.delete.ts -> DELETE /orders/:id
index.<method>.ts for the root  e.g. index.get.ts -> GET /
<method> is one of: get, post, put, patch, delete
```

Subdirectories aren't supported. Static segments win over params, so `users.me.get.ts` is matched before `users.$id.get.ts`.

### 2. Every route declares a contract

| Field | Required | Meaning |
|---|---|---|
| `auth` | always | `'public'` (anyone), `'user'` (logged in) or `'admin'` (logged in with role `admin`). |
| `input` | always | Zod schemas for `params`, `query` and `body`. Use `{}` when there is no input. Undeclared keys are dropped. |
| `output` | always | A Zod schema for exactly what the client may see. Everything else is removed before responding. |
| `owner` | on `user` routes | The field that holds the owning user's id, e.g. `'userId'`. |
| `load` | on `user` routes with a `:param` | Fetches the resource by `params`. It never sees the user, so it can't fake ownership. |
| `handler` | always | Your logic. It receives typed `input`, the loaded `resource` and the `user`. |
| `rateLimit` | optional | `{ max, windowSec }`. Expected on login, register and reset routes. |
| `unsafe` | optional | The only escape hatch. See [Escape hatches](#escape-hatches-unsafe). |

Import everything from `owned`, never from `zod` directly:

```ts
import { defineRoute, z } from 'owned'
```

Types are inferred end to end. `input.params` is typed from its schema, `resource` from what `load` returns (never `null`: the server answers 404 before your handler runs), `user` is non-optional on `user` and `admin` routes, and the handler must return what `output` declares.

### 3. Ownership is decided by the route's shape

The shape comes from the **method and the path**, never from the output schema, so it can't be dodged by reshaping the response:

| Shape | Detected by | How ownership is enforced |
|---|---|---|
| **resource** | the path has a `:param` | `load` fetches the resource. If it doesn't exist, or its `owner` field isn't the caller, the answer is **404**, and the handler never runs. |
| **list** | `GET` without a `:param` | An array output is filtered: items whose `owner` field isn't the caller are removed. A single object with the `owner` field is the caller's own record (`GET /me`, `GET /settings`), and it must be the caller. |
| **create / action** | `POST`, `PUT`, `PATCH`, `DELETE` without a `:param` | The body may not carry the owner field. The response must include it, and it must be the caller. |

Owners are compared as `String(resource[owner]) === String(user.id)`. If either side is `null` or `undefined`, access is denied.

### 4. Examples

These are the templates `owned init` ships in `AGENTS.md`.

**Public route:** anyone can call it, no owner. `routes/health.get.ts`

```ts
import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'public',
  input: {},
  output: z.object({ ok: z.literal(true) }),
  handler: () => ({ ok: true }),
})
```

**List route:** returns only the caller's items. `routes/notes.get.ts`

```ts
import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: {},
  owner: 'userId',
  output: z.array(z.object({ id: z.string(), userId: z.string(), text: z.string() })),
  handler: ({ user }) => getDb().notes.where((note) => note.userId === String(user.id)),
})
```

**The caller's own record:** a GET without a `:param` that returns one object, owned by the caller. `routes/me.get.ts`

```ts
import { defineRoute, z } from 'owned'

export default defineRoute({
  auth: 'user',
  input: {},
  owner: 'id',
  output: z.object({ id: z.string(), role: z.string() }),
  handler: ({ user }) => ({ id: String(user.id), role: user.role ?? 'user' }),
})
```

**Create route:** the owner comes from the logged-in user, never from the body. `routes/notes.post.ts`

```ts
import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: { body: z.object({ text: z.string().min(1) }) },
  owner: 'userId',
  output: z.object({ id: z.string(), userId: z.string(), text: z.string() }),
  handler: ({ input, user }) =>
    getDb().notes.insert({ id: crypto.randomUUID(), userId: String(user.id), text: input.body.text }),
})
```

**Resource route:** `load` fetches by params, and `owned` checks the owner before the handler. `routes/notes.$id.delete.ts`

```ts
import { defineRoute, z } from 'owned'
import { getDb } from '../db.ts'

export default defineRoute({
  auth: 'user',
  input: { params: z.object({ id: z.string() }) },
  load: ({ params }) => getDb().notes.find(params.id),
  owner: 'userId',
  output: z.object({ ok: z.literal(true) }),
  handler: ({ resource }) => {
    getDb().notes.remove(resource.id)
    return { ok: true }
  },
})
```

### 5. Schemas must be closed

`output`, `input.body`, `input.query` and `input.params` can't use schemas that let undeclared data through: `z.looseObject`, `.passthrough()`, `.catchall()`, `z.record`, `z.any` and `z.unknown`. Types that can't be inspected, such as `z.bigint` or a bare `.transform()` without `.pipe()`, aren't allowed either. Nullables, unions, enums, dates, defaults and recursive schemas are fine.

Output fields whose names look like secrets (`password`, `hash`, `secret`, `token`, `apiKey`, `ssn`) are errors unless explicitly allowed.

### Escape hatches: `unsafe`

Sometimes a route really is an exception: `GET /me` has no owner field, and a demo endpoint might really be publicly writable. All exceptions go in a single block, each with a reason:

```ts
unsafe: {
  noOwner: 'returns only the current user',
}
```

| Key | Allows |
|---|---|
| `noOwner` | a `user` route without an `owner` |
| `publicWrite` | `DELETE` / `PUT` / `PATCH` with `auth: 'public'` |
| `exposeSensitive` | `{ fieldPath: reason }` for sensitive-looking output fields |
| `ownerFromClient` | a body that carries the owner field |

A reason must be at least 15 characters ("ok" doesn't count), unknown keys are errors, and **every use is a warning**. Because the agent is told to finish only at 0 warnings, it can't use `unsafe` to turn the check green. `grep -r "unsafe:" routes/` shows every risk in the project.

## Commands

```
usage: owned init
       owned check [--json]
       owned audit
       owned dev
       owned start
```

### `owned init`

Creates a project in the current directory:

| File | What it is |
|---|---|
| `package.json` | An ESM project with `engines.node >= 22.18`, depending on `owned` and `typescript`. |
| `tsconfig.json` | `strict`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions` and `noEmit`: the flags Node's type stripping needs. |
| `owned.config.ts` | `authenticate(c)` turns a request into `{ id, role }` or `null`. The generated version reads `x-user-id` / `x-user-role` **only when `NODE_ENV=test`** and returns `null` otherwise. Replace it with real session or token verification. |
| `db.ts` | An in-memory store behind a lazy `getDb()`. Swap in your database, but keep it lazy. |
| `routes/health.get.ts` | A public example route. |
| `AGENTS.md`, `CLAUDE.md` | Instructions for the agent, generated from the same rules `owned check` enforces. |

It never overwrites an existing file. Running it twice changes nothing.

### `owned check`

Run it from the project root. It:

1. finds every file in `routes/`;
2. imports each one with Node's native type stripping, with `OWNED_CHECK=1` set so modules can skip import-time side effects;
3. checks every contract rule;
4. runs `tsc --noEmit` with the project's own TypeScript. It never writes `.js` files, even if your `tsconfig.json` would.

Each problem is reported with the fix to apply:

```
✗ routes/orders.$id.delete.ts  [rule 3 load-required]
  /orders/:id acts on one resource; load it so owned can check that it belongs to the user
  fix:
    load: ({ params }) => getDb().orders.find(params.id),

✗ routes/users.$id.get.ts  [rule 6 sensitive-field]
  output exposes passwordHash, which looks like a secret
  fix:
    remove passwordHash from output, or:
    unsafe: { exposeSensitive: { 'passwordHash': '<why it is safe to expose>' } },

✗ routes/history.get.ts  [rule 16 module-load]
  cannot find '../db': Node needs the file extension on relative imports
  fix:
    import ... from '../db.ts'
```

Problems Node hits before the contract can even be read are translated too: a missing `.ts` extension, a `.js` import of a `.ts` file, a missing package, `enum`, constructor parameter properties, syntax errors, and modules that connect to a database at import time.

`--json` prints a machine-readable report for agents:

```json
{
  "ok": false,
  "errors": 1,
  "warnings": 0,
  "unsafeCount": 0,
  "routes": [{ "file": "routes/orders.$id.delete.ts", "method": "delete", "path": "/orders/:id", "shape": "resource" }],
  "violations": [{ "rule": 3, "id": "load-required", "severity": "error", "file": "routes/orders.$id.delete.ts", "message": "...", "fix": "..." }]
}
```

| Exit code | Meaning |
|---|---|
| `0` | no errors (warnings don't fail the command) |
| `1` | at least one error |
| `2` | usage error, or no `routes/` directory |

### `owned audit`

A report for the human, built from the same analysis as `owned check`. One line per route says who can call it, whose data it touches and how owned verifies that, followed by the fields the client receives. Then every `unsafe` exception with the reason someone gave:

```
owned audit: a contract report, not a professional security audit

PUBLIC  GET     /health     ok
                returns ok
USER    GET     /notes      ok  owner: userId (filtered in memory ⚠)
                returns id, userId, text
USER    POST    /notes      ok  owner: userId (verified in response)
                returns id, userId, text
USER    DELETE  /notes/:id  ok  owner: userId (verified before handler)
                returns ok
USER    GET     /me         ok  no owner (unsafe.noOwner)
                returns id, email

unsafe exceptions:
  GET /me  unsafe.noOwner: "returns only the caller from ctx.user"

⚠ GET /notes  filtered in memory: use where userId = ctx.user.id in your query

1 unsafe use · 0 errors · 1 warning
```

A route with errors shows `✗ N errors` and claims nothing about ownership. It is a report: it always exits `0`, except `2` when there is no `routes/` directory. It describes what the contracts declare and the runtime will enforce. It isn't a penetration test.

### `owned dev`

Serves the project on `PORT` (default `3000`) and restarts on every change to a `.ts` file in the project (`routes/`, `owned.config.ts`, `db.ts`, ...). Each restart is a fresh process that runs the full `owned check`, `tsc` included, before it serves. While anything has an error, your API answers **503** and the terminal prints the violations.

Open **`http://localhost:3000/_owned`** for the dev panel. It's made for people who don't read contracts or status codes:

- every route in one plain sentence ("Only the owner can delete it", "Each user sees only their own items");
- while owned won't serve, the errors to fix, each with the code to change;
- a form to send any request as **Ana**, **Bob**, **Admin** or **Nobody**, with the answer explained ("Not found, or it belongs to someone else. owned answers the same in both cases").

The panel only exists in `owned dev`, never in `owned start`, because it lets anyone act as a test user. Test users need `NODE_ENV=test`.

```sh
NODE_ENV=test npx owned dev
curl -X POST localhost:3000/notes -H 'x-user-id: ana' -H 'content-type: application/json' -d '{"text":"hi"}'
curl -X DELETE localhost:3000/notes/<ana's note id> -H 'x-user-id: bob'   # 404
```

### `owned start`

The same server without the watcher and without `tsc` (run that in CI). It checks every contract at boot and exits `1` on any error, so a broken route never reaches production. With the generated `owned.config.ts`, every `user` and `admin` route answers 401 unless `NODE_ENV=test`. Replace it with real session or token verification before deploying.

### Supabase (optional)

If your users sign in with Supabase Auth, owned can verify their tokens. Nothing changes for projects that don't use Supabase: it lives under `owned/supabase`, and `@supabase/supabase-js` is an optional peer dependency.

```sh
npm install @supabase/supabase-js
```

```ts
import { defineConfig } from 'owned'
import { supabaseAuth } from 'owned/supabase'

const verifySupabase = supabaseAuth({
  url: process.env.SUPABASE_URL ?? '',
  publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? '',
})

export default defineConfig({ authenticate: verifySupabase })
```

The client sends `Authorization: Bearer <access token>`. owned then:

- verifies the token with Supabase (locally against your project's public keys, or with the Auth server for legacy HS256 projects);
- accepts only signed-in users (`role: authenticated`), and refuses anonymous sign-ins unless you pass `allowAnonymous: true`;
- reads the admin role from `app_metadata` only. `user_metadata` is ignored, because users can edit it themselves;
- answers 500, not "nobody", if Supabase can't be reached, so an outage never lets anyone in;
- refuses to start with a secret key or a non-https URL.

**Rule 18:** `owned check` fails if any code the server runs (every route, `owned.config.ts`, and everything they import) uses a Supabase secret key (`sb_secret_...`, `SUPABASE_SECRET_KEY`, `service_role`). That key bypasses row level security, so one bug there exposes every user's data. Keep tasks that need it in a script the server never imports, such as `scripts/`.

### What every request goes through

The order is fixed, and a route can't skip a step:

1. `authenticate(c)`: no user on a `user`/`admin` route → **401**; a thrown error or a user without an `id` → **500**. Not admin on an `admin` route → **403**.
2. Input: `params`, `query` and `body` are parsed by their schemas, and undeclared keys are dropped. Invalid → **400** with `fields`; a non-JSON body → **415**; over 1 MB → **413**.
3. `load({ params })`: nothing found → **404**. On a `user` route, an owner that isn't the caller is also **404**, so another user's ids look exactly like missing ones.
4. The handler runs. `throw httpError(409, 'conflict', 'title already used')` sends that 4xx. Anything else thrown is logged and becomes a **500** that leaks nothing.
5. On a `user` route, a create that returns another owner is a **500**, and a list drops other users' items.
6. The result is parsed by `output`: undeclared fields (a `passwordHash` in the row) are removed, and a mismatch is a **500**.

Every error has the same body: `{ "error": { "code": "not_found", "message": "not found" } }`. The full diagram is in [How owned works](docs/HOW-IT-WORKS.md#what-happens-on-every-request).

### Rules

| # | id | severity | rule |
|---|---|---|---|
| 1 | `contract-missing` | error | auth, input, output and handler are required |
| 2 | `owner-required` | error | user routes declare an owner (or unsafe.noOwner) |
| 3 | `load-required` | error | routes with a :param load the resource they act on |
| 4 | `owner-not-applicable` | error | admin and public routes do not declare an owner |
| 5 | `public-write` | error | DELETE/PUT/PATCH are not public (or unsafe.publicWrite) |
| 6 | `sensitive-field` | error | no sensitive fields in output (or unsafe.exposeSensitive) |
| 7 | `owner-from-client` | error | the body does not carry the owner field (or unsafe.ownerFromClient) |
| 8 | `open-schema` | error | input and output schemas are closed and supported |
| 9 | `list-output` | error | GETs without a param and with an owner return an array, or one object with the owner field (the caller's own record) |
| 10 | `file-name` | error | route files follow <segments>.<method>.ts |
| 11 | `auth-rate-limit` | warning | login/register/reset routes declare a rateLimit |
| 12 | `owner-in-output` | error | create/action routes with an owner return the owner field |
| 13 | `unsafe-invalid` | error | unsafe uses known keys with real reasons |
| 14 | `unsafe-used` | warning | every use of unsafe is reported |
| 15 | `params-mismatch` | error | input.params declares exactly the path params |
| 16 | `module-load` | error | route modules load under Node type stripping without side effects |
| 17 | `typecheck` | error | the project typechecks with tsc --noEmit |
| 17 | `typecheck-skipped` | warning | tsc could not run, so type errors were not checked |
| 18 | `supabase-secret-key` | error | code the server runs never uses a Supabase secret key |

This table is generated from the same source as the checker, and a test fails if it drifts.

## Status

| Piece | State |
|---|---|
| Contract checker (all rules above) | ✅ done |
| `owned check` (native loading, Node error translation, `tsc`, `--json`) | ✅ done |
| Typed `defineRoute` / `defineConfig` | ✅ done |
| `owned init` + generated `AGENTS.md` | ✅ done |
| Agent compliance eval (`npm run eval`): Claude Code builds a comments CRUD from `AGENTS.md` alone, scored on `owned check`, `auth`/`owner` per route and untouched protected files | ✅ done · first real run passed (0 errors, 0 warnings, 0 unsafe, $0.25) |
| Hidden HTTP ownership probes + plain-Hono baseline (`npm run eval`, `npm run compare`) | ✅ done · 87 real runs, owned 0 leaks, gate passed ([evidence](docs/EVIDENCE.md)) |
| Runtime pipeline on Hono (auth → input → load → owner → handler → strip), file-based loader | ✅ done |
| `owned dev` / `owned start` (refuse to boot when the check fails) | ✅ done |
| `owned audit`: a security report a human can read in 10 seconds | ✅ done |
| Example app with planted bugs + end-to-end ownership tests | ⏳ planned |
| CI on every push and PR, release workflow with provenance, tarball smoke test | ✅ done |
| First npm release: [`0.1.0`](https://www.npmjs.com/package/owned), published from CI with provenance | ✅ done |

Later (v2): `owned attack` (two synthetic users try to reach each other's data), a database layer scoped to the current user, pagination with totals, real rate limiting, configurable roles.

### Known limits

- Ownership is a single field compared with the user id. Nested or team-based ownership isn't supported yet.
- `admin` means `user.role === 'admin'`. Roles aren't configurable yet.
- `rateLimit` is declared and checked for presence, but not enforced yet.
- `owned check` isn't a professional security audit. It enforces the contract. Logic bugs inside a handler are still yours.

## Development

To work on `owned` itself, or to try unreleased changes in a project:

```sh
git clone https://github.com/AguacateVelarde/owned.git
cd owned && npm install

mkdir ../my-api && cd ../my-api
node ../owned/bin/owned.ts init
npm install ../owned
npx owned check
```

In the `owned` repo:

```sh
npm install
npm test            # node:test, TypeScript run natively
npm run typecheck   # tsc --noEmit
npm run build       # compile to dist/ (JavaScript + .d.ts + the published package.json)
npm run test:pack   # build, pack dist/, install the tarball outside the repo, run init/check/audit/start
npm run eval        # agent eval (spends tokens: see docs/ARCHITECTURE.md)
npm run eval -- --fake test/fixtures/eval-solutions --runs 1   # same harness, fixture solutions, no tokens
```

```
bin/owned.ts          CLI entry
src/index.ts          public API: defineRoute, defineConfig, z
src/define.ts         route and config types
src/cli.ts            argv parsing and commands
src/contract/         analyzeRoute: route-file parsing, contract parsing, rules, schema inspection
src/check/            owned check: loading, error translation, tsc, output
src/init/             owned init: templates, AGENTS.md, file writing
src/audit/            owned audit: the human report
src/runtime/          request pipeline on Hono, config loading, node:http adapter
src/dev/              owned dev: watcher and server supervisor
scripts/              build: dist/ and its package.json
smoke/                tests against the packed tarball (npm run test:pack)
evals/                agent eval harness (npm run eval)
test/                 unit, type, CLI end-to-end tests and fixture projects
docs/                 ARCHITECTURE.md, GLOSSARY.md
```

The target behavior for v1 is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md). Conventions: tests come first, the code has no comments (the reasoning lives in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)), every violation ships with a fix, and every line is covered (the few that only run inside spawned processes are covered by the end-to-end tests, which the coverage tool can't see). Domain terms are defined in [docs/GLOSSARY.md](docs/GLOSSARY.md).

## Releasing

CI (`.github/workflows/ci.yml`) runs the typecheck, the unit tests and the tarball smoke test on Node 22.18, 22, 24 and 26 for every push and pull request.

The repo's `package.json` is `private`. What gets published is `dist/`, built by `npm run build` with its own `package.json`. To release:

1. Bump `version` in `package.json`, add the entry to [CHANGELOG.md](CHANGELOG.md), and merge to `main`.
2. Push a tag that matches the version: `git tag v0.1.0 && git push origin v0.1.0`.
3. `.github/workflows/release.yml` checks that the tag matches, reruns every test, and runs `npm publish ./dist --provenance` through npm trusted publishing (OIDC). No npm token is stored anywhere.

Trusted publishing has to be enabled once on npmjs.com, under the package's settings: publisher GitHub Actions, repository `AguacateVelarde/owned`, workflow `release.yml`.

## License

[MIT](LICENSE)
