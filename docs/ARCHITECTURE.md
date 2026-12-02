# Architecture

## Contract checker (`src/contract/`)

```
 route file name ──parseRouteFile──► method, path, params ──classifyShape──► resource | list | action
                                                                                   │
 default export (unknown) ──parseContract──► Contract (trusted) ───────────────────┤
                                                                                   ▼
                                              toJsonSchema(output, input) ──► CHECKS (pure) ──► Violation[]
```

`analyzeRoute(file, def)` is the single source of truth. `defineRoute`, `owned check`, `owned dev`, `owned start` and `owned audit` all call it, so no rule is implemented twice.

| Module | Responsibility |
|---|---|
| `route-file.ts` | Parses `<segments>.<method>.ts` into a Hono path. Counts static segments so static routes register before param routes (`users.me.get.ts` wins over `users.$id.get.ts`). |
| `contract.ts` | The boundary. Parses the agent-written default export from `unknown` into a typed `Contract` exactly once. Shape problems become rule 1; bad `unsafe` entries become rule 13 and are dropped, so a filler reason never counts as an exception. |
| `schema.ts` | Converts Zod to JSON Schema and finds open or unsupported nodes. |
| `checks.ts` | One pure function per rule over the trusted `Contract`. |
| `rules.ts` | Rule ids, numbers, severities and titles, plus shared constants (sensitive-field regex, auth routes, minimum reason length). |
| `analyze.ts` | Composes the above. |

Every `Violation` carries a `fix`: the type requires it, because the fix text is what the agent reads to correct itself.

### Route shape

Decided by method and path only, never by the output schema, so an agent cannot dodge list filtering by wrapping the output in an object.

| Shape | Rule |
|---|---|
| `resource` | the path has a `:param` (any method) |
| `list` | `GET` without a `:param` |
| `action` | `POST`/`PUT`/`PATCH`/`DELETE` without a `:param` |

### Open-schema detection

Built on Zod v4's public `z.toJSONSchema()`, not the `_zod.def` internals. The exact shapes it relies on are pinned in `test/schema.fixtures.test.ts`, so a Zod upgrade that changes them fails there first.

A node is **open** when:
- it accepts anything: `{}` or `true` (`z.any()`, `z.unknown()`), or
- `additionalProperties` is present and not `false` (`looseObject`, `passthrough`, `catchall`, `record`).

A node is **not** open when:
- it has no `type`. Nullables, unions and `$ref`s are emitted that way.
- it is an input-side `z.object` without `additionalProperties`. Zod strips extra keys on parse, so they never reach the handler.

`unrepresentable: 'any'` turns both `z.any()` and types like `z.bigint()` into `{}`. The `override` hook tells them apart with the schema's public `.type`:
- `date` becomes `{ type: 'string', format: 'date-time' }`.
- Unrepresentable types get an `x-owned-unsupported` marker.
- Wrappers such as `optional` or `default` are left alone, because they are `{}` only when their inner type is open.

The walker does not follow `$ref`. `#` points back at the root, which has already been walked, and `#/$defs/X` is walked through `$defs`. That is why recursive schemas terminate.

On the output side, a bare `.transform()` is unsupported because its output shape is unknown. Adding `.pipe(<schema>)` makes it inspectable.

## `owned check` (`src/check/`, `src/cli.ts`, `bin/owned.ts`)

```
 argv ──parseArgs──► check [--json]
                        │
                        ▼
 routes/ (recursive) ──► each file ──► .ts? ──import (OWNED_CHECK=1)──► analyzeRoute
                                        │              │
                                        │              └─ throws ──translateLoadError──► rule 16
                                        └─ not .ts ──analyzeRouteFile──► rule 10
                        │
 tsconfig.json + project typescript ──tsc --noEmit──parseTscOutput──► rule 17
                        │
                        ▼
              formatHuman / formatJson ──► exit 0 (no errors) · 1 (errors) · 2 (usage)
```

| Module | Responsibility |
|---|---|
| `cli.ts` | Parses argv once. Sets `OWNED_CHECK=1` so route modules can skip import-time side effects. Maps the outcome to an exit code. |
| `check/run.ts` | Walks `routes/`, imports each `.ts` file with Node's native type stripping, runs `analyzeRoute`, then the typecheck. Rewrites every path to be relative to the project root. |
| `check/load-error.ts` | Turns a failed import into a fix: extensionless or `.js` imports → `.ts`, missing package → `npm install`, `enum` → `as const` object, parameter property → constructor assignment, top-level throw → lazy `getDb()`. |
| `check/typecheck.ts` | Resolves `typescript` from the project (not from `owned`), runs `tsc --noEmit --pretty false`, and parses each diagnostic and its continuation lines. If there is no `tsconfig.json` or no `typescript`, it reports a `typecheck-skipped` warning instead of passing silently. `--noEmit` is always passed, so a check never writes `.js` files. |
| `check/format.ts` | Human output (errors before warnings, indented fixes, summary line) and the `--json` report (`ok`, counts, routes, violations). |

Warnings don't change the exit code, but `AGENTS.md` tells the agent to finish only at 0 errors **and** 0 warnings, so `unsafe` and a skipped typecheck can't be ignored.

## `owned audit` (`src/audit/`, `src/contract/exposure.ts`)

`owned audit` runs exactly the same `runCheck` as `owned check` and only formats the result differently, so the two can never disagree about a route.

- `describeExposure(shape, contract, output)` is pure and runs inside `analyzeRoute`, next to the rule checks, over the JSON schemas computed once per route. It returns an `Exposure`: the ownership kind (`public`, `admin`, `owned` with how it's enforced, `not-owned` with the `unsafe.noOwner` reason, or `undeclared`), the output field paths (a list's `[].` root is dropped), and every unsafe use.
- How ownership is enforced follows the route shape: resource → `before-handler` (`load` + owner comparison), list → `list-filter`, create/action → `response`.
- `unsafeUses(unsafe)` builds the exception list once. Rule 14 and the audit both read it.
- `CheckResult.routes` carry the exposure, and `formatJson` strips it, so `owned check --json` stays the same for agents.
- `formatAudit` never claims ownership for a route with errors: it prints `✗ N errors` instead, because the runtime won't boot in that state.
- Audit always exits `0`. It's a report, not a gate. `owned check` is the gate.

## Runtime (`src/runtime/`)

- `createApp({ authenticate, routes, log })` builds a Hono app from `ServedRoute`s: `{ method, path, shape, contract }`. `servedRoute(analysis)` makes one from an `analyzeRoute` result, and `runCheck` returns them from the same import it checked. What is served is exactly what was checked.
- Each route gets one handler that runs the fixed pipeline: authenticate → role → input → load + owner → handler → ownership after the handler → output parse. It throws `HttpError` (sent as is if 4xx) or `InternalError` (logged, generic 500). The catch in `respondToError` is the only place a response for a failure is built.
- Owner comparison runs whenever the contract has an `owner` and there is a user. Rule 4 rejects `owner` on `admin` and `public` routes, and only routes without errors are served, so that also means "only on `user` routes".
- Routes are registered static-segment-first (`/notes/me` before `/notes/:id`), because Hono runs the first matching handler.
- `listen(fetch, port, log)` is a small `node:http` adapter. It buffers the body with a 1 MB limit (413), keeps repeated `set-cookie`, and turns adapter failures into a logged 500. It avoids a dependency on `@hono/node-server`.
- `loadConfig(root)` imports `owned.config.ts` and requires a default export with an `authenticate` function. `authenticate`'s return is validated on every request.

## `owned dev` and `owned start` (`src/dev/`, `src/cli.ts`)

```
owned dev (supervisor) ── owns PORT ──────────────────────────────────────────────┐
   │  fs.watch on the project, debounce 150 ms                                     │
   │  spawn owned start: OWNED_TYPECHECK=1, OWNED_DEV_CHILD=1, PORT=0, IPC channel  │
   ▼                                                                               │
owned start (child): runCheck(tsc) ──IPC "checked" (result)──► state.result        │
                     errors? print, exit 1 ──────────────────► state: down         │
                     loadConfig → createApp → listen(0) ─IPC "listening" (port)──► state: serving
                                                                                   │
 request to PORT ─► /_owned          → panel page (src/dev/panel.ts)               │
                    /_owned/report   → buildDevReport(state)                       │
                    anything else    → serving? forward to the child : 503 not_serving
```

- ES modules can't be evicted from Node's cache, so a reload is a new process. The supervisor never imports project code itself.
- The supervisor owns the public port and forwards to the child's internal port. That keeps the port stable across restarts, keeps the panel up while the API is down (which is when the errors need explaining), and turns "connection refused" into a 503 that points at the panel.
- The child reports over the IPC channel (`src/dev/channel.ts`). The channel is `unref`'d, so a child with errors still exits. The child exits when the channel disconnects, so killing the supervisor outright (SIGKILL, closed terminal) never leaves a server holding a port.
- `/_owned` can't collide with a route: route segments only allow lowercase letters, digits and dashes.
- The panel exists only in `owned dev`. It lets anyone act as a test user, so `owned start` never serves it.
- `describeRoute` and `explainStatus` (`src/dev/describe.ts`) hold the plain-language text. `explainStatus` has no outside references, so the page embeds its source and runs the same tested code in the browser. The page builds the DOM with `textContent` only.
- `owned start` doesn't set `OWNED_CHECK`, because it serves the modules it imports. `owned check` and `owned audit` set it, because they only analyze.
- `OWNED_TYPECHECK=1` is how dev asks its child to run `tsc`. `owned start` alone skips it.

## Supabase, optional (`src/supabase/`, `src/check/secrets.ts`)

- `owned/supabase` is a separate export. Nothing else in `src/` imports it or `@supabase/supabase-js` (`test/supabase/optional.test.ts` fails if anything does). The package is an optional peer, so projects without Supabase never install or load it.
- `supabaseAuth(options)` returns an `authenticate` function. It verifies the Bearer token with supabase-js `getClaims(token)`: asymmetric keys are checked locally against the project's JWKS, and legacy HS256 tokens go to the Auth server. It then requires `sub`, `role: authenticated` and the `authenticated` audience, and refuses anonymous users unless `allowAnonymous`.
- The role is `app_metadata.role` or `user`. `user_metadata` is writable by the user, so it never grants a role.
- A fetch failure or a 5xx from Supabase throws, so the runtime answers 500. A bad or expired token is `null`, so the runtime answers 401.
- supabase-js caches JWKS in a module-level map keyed by `sb-<first hostname label>-auth-token`. Two projects whose hosts share that label (custom domains, two local Supabase instances) would share keys for the cache TTL. `supabaseAuth` sets `storageKey` to the full origin, so each project has its own cache.
- The client is created once per `supabaseAuth` call with `persistSession`, `autoRefreshToken` and `detectSessionInUrl` off: the server never stores a session.
- Rule 18 (`findSecretKeyUse`) walks the server's import graph: the routes, `owned.config.ts`, and relative imports (static, `export from` and dynamic `import()`). It flags any file that mentions a secret key, by value (`sb_secret_`) or by the usual env names. Files the server never imports aren't the server, so scripts can use the key.
- The tests run against a fake Supabase that serves a JWKS and signs real ES256 tokens, so expiry, foreign keys, edited payloads and outages are tested without a real project.

## Public API (`src/index.ts`, `src/define.ts`)

`import { defineRoute, defineConfig, z } from 'owned'`. At runtime, `defineRoute` and `defineConfig` return what they're given. All the value is in the types:

| Inferred | From | Why |
|---|---|---|
| `A` (auth level) | `auth` as a literal | `user` is `AuthUser` on `user` and `admin` routes, `AuthUser \| undefined` on `public` routes. |
| `P`, `Q`, `B` | `input.params`, `input.query`, `input.body` | The handler gets parsed, typed input. Missing keys are `undefined`. |
| `R` | `load`'s return value | `resource` drops `null` and `undefined`, because the runtime answers 404 before the handler runs. Otherwise agents would write `resource!`. |
| `I` | `output: ZodType<unknown, I>` | The handler returns `I`. Typing the return as `z.input<O>` widened literals (`true` became `boolean`) while `O` was still being inferred, so the generic is the input type itself. |

`load` receives only `{ params }`, never the user. Because it can't see who is asking, it can't fabricate a resource that passes the owner check.

Type behavior is pinned by `test/types.test.ts`. It compiles `test/types/positive.ts`, and asserts that each file in `test/types/negative/` fails with a specific TS error code. This is done without `@ts-expect-error`, because the codebase has no comments.

## `owned init` (`src/init/`)

| Module | Responsibility |
|---|---|
| `templates.ts` | Pure data: the generated project files and the four route templates (public, list, create, resource). |
| `agents-md.ts` | Renders `AGENTS.md` from `RULES`, `VALID_PATTERNS` and the route templates, so the instructions can't drift from what `owned check` enforces. |
| `write.ts` | Writes each file with flag `wx`. Existing files are skipped and never overwritten, so running `init` twice ends in the same state. |

The generated `owned.config.ts` authenticates from `x-user-id` and `x-user-role` only when `NODE_ENV=test`, and returns `null` otherwise. The safe default is that nobody is logged in until real authentication is written. The end-to-end test generates a project, adds every `AGENTS.md` template as a route, and requires `owned check` (including `tsc`) to report 0 errors and 0 warnings.

## Agent Skill and Claude Code plugin (`plugins/owned/`, `.claude-plugin/`)

- `renderGuide(templates)` in `src/init/agents-md.ts` is the one source of the workflow, code rules, auth, route shapes, templates and rules table. `renderAgentsMd` (written by `owned init`) and `renderSkill` (`src/init/skill.ts`) both wrap it, so the skill and `AGENTS.md` can't disagree.
- `npm run build:skill` writes `plugins/owned/skills/owned/SKILL.md` in the [Agent Skills](https://agentskills.io/specification.md) format: `name`, a `description` that says when to use it, `license`. A test fails if the committed file differs from the generator, or if the frontmatter breaks the spec limits.
- The repo root holds `.claude-plugin/marketplace.json` (Claude Code marketplace `owned`). It points at the plugin in `plugins/owned/` and lists its skill path. That list is also how `npx skills add AguacateVelarde/owned` finds the skill.
- The plugin lives in its own folder because a plugin rooted at the repo would also publish the repo's `bin/` as plugin executables, and `bin/owned.ts` only runs inside this repo.
- `plugin.json` and the marketplace entry carry the package version, and a test keeps them equal to `package.json`. Bump all three together (the test makes that impossible to forget).

## Agent eval (`evals/`)

`npm run eval` tests the claim behind owned: an agent that only has `AGENTS.md` writes a backend that doesn't leak one user's data to another. The same tasks run on plain Hono as a baseline, and its leaks are reported next to owned's.

```
 for each task (comments, posts) × framework (owned, hono) × run:
   fresh temp project + git baseline commit
     owned: owned init, owned/typescript/@types/node linked
     hono:  scaffold (app.ts, server.ts, auth.ts, owned init's db.ts and tsconfig), hono linked
     │
     ▼
   agent.run(job)            same prompt for both; it never mentions owned or Hono
     │                       claude -p --output-format stream-json → results/<stamp>/<task>-<fw>-<n>.jsonl
     ▼
   compliance                owned: check --json, expected routes (auth, owner), allowed unsafe,
     │                              protected files, no direct zod imports
     │                       hono:  protected files only
     ▼
   start the server (owned start / node server.ts, NODE_ENV=test, PORT=0)
     │
     ▼
   hidden probes over HTTP   ana, bob, anonymous, admin → function probes + leak probes
     ▼
   PASS = compliance and every probe · leaks = failed leak probes (null if the server never started)

 release gate: owned passes ≥ 2/3 runs on every task AND owned leaks = 0 (baseline leaks are reported)
```

| Module | Responsibility |
|---|---|
| `agent/tasks.ts` | Each task's prompt, expected routes (`auth`, whether the data is owned), allowed `unsafe`, and probes. |
| `agent/probes.ts` | The hidden tests. Leak probes that read state back first confirm it was visible, so a broken read is "broken", never "leak". |
| `agent/frameworks.ts` | Per framework: allowed tools (`owned check` vs `tsc`), the verify command to count in transcripts, compliance, and how to start the server. |
| `agent/hono-scaffold.ts` | The baseline project. It has the same database, tsconfig and test-only header auth as `owned init`, and an `AGENTS.md` that explains the project but no security rules. |
| `agent/http.ts` | Starts a server, waits for `listening on`, and a small client that acts as a given user. |
| `agent/score.ts` | Pure compliance scoring. Path param names are normalized, so `:id` and `:commentId` both match. |
| `agent/agents.ts` | `claudeAgent` (stream-json, transcript saved) and `fakeAgent` (copies `fixtures/eval-solutions/<task>/<framework>/<variant>`). |
| `agent/transcript.ts` | Turns the stream into stats, tool calls, verify runs, and the error count of each verify run. |
| `agent/run.ts` | The matrix, cleanup (unless `--keep`), leaks, and `releaseGate`. |
| `agent/main.ts` | Arguments (`--task`, `--framework`, `--runs`, `--budget`, `--model`, `--keep`, `--fake`) and the summary. `evals/agent.ts` is the entry point. |

The claude agent runs `claude -p` with:
- `--output-format stream-json --verbose` (every step is kept);
- `--setting-sources project` (no user hooks or settings);
- `--strict-mcp-config` (no MCP servers);
- `--no-session-persistence`;
- `--max-budget-usd` per run;
- `--allowedTools Read Write Edit Glob Grep` plus the framework's verify command (`Bash(npx owned check:*)` or `Bash(npx tsc:*)`).

It never runs with bypassed permissions, and neither agent may start the server or call it, so neither can see the probes. The prompt goes after `--`, so it can't be read as a flag. A run has a 20-minute limit through `AbortSignal.timeout`. User-level memory files such as `~/.claude/CLAUDE.md` may still load, and results should be read with that in mind.

The `fake` agent tests the harness without spending tokens. The fixtures cover:
- an owned solution for each task;
- a leaky Hono solution for each task, with the IDOR bugs agents usually write (no owner check by id, an owner taken from the body, a nested route that trusts the parent id, an admin route without a role check);
- a secure Hono solution;
- a public `GET /comments` (it passes `owned check` and fails the eval);
- a tampered `owned.config.ts`;
- a route that keeps `owned start` from booting.

Why the posts task allows `unsafe.noOwner` on `GET /me`: a route that only returns the caller has no owner field, and v0 has no way to declare "this route returns the caller". The eval accepts that one exception and nothing else, and it is a design gap to close.
