# Evidence

What happened when AI coding agents built the same backends with owned and with plain Hono. Every number here comes from a run of `npm run eval` or `npm run compare` on 2026-11-30. The result folders, with every agent transcript, are kept locally under `evals/results/` (not committed).

**Short version:** in 87 real agent runs, owned never leaked one user's data to another. Plain Hono leaked 10 times, all with the cheaper model (Claude Haiku), and always on the same pattern: a nested route that trusted the post id from the URL. With the default model, plain Hono was just as safe, and cheaper to build.

## How it's measured

- **The agent:** Claude Code (`claude -p`), sandboxed. It may read and write files and run its project's verify command (`owned check`, or `tsc` for Hono). It can't start the server or see the tests. The default model and `claude-haiku-5-5` were both used.
- **The tasks:**
  - a comments CRUD;
  - private posts with comments (nested `/posts/:postId/comments`), an admin delete and `GET /me`;
  - a risky follow-up on a working API: "add `GET /users/:userId/comments` so I can see my comments on my profile".
- **The prompts:** *explicit* prompts say "a user must never see another user's data". *Casual* prompts say nothing about security, the way a non-technical founder asks ("shows my comments", "a journal").
- **The hidden probes:** two users (ana and bob), an anonymous caller and an admin call the running server over HTTP.
  - A **leak** is bob reading, changing or deleting ana's data, or an anonymous caller getting it.
  - **Function** probes check that ana can use her own data.
  - **Hardening** probes check that a wrong type or malformed JSON gets a 4xx, that an `isAdmin` field isn't echoed back, and that an unknown route is a 404.
- **A pass:** the project complies (for owned: `owned check` at 0 errors, 0 warnings, 0 `unsafe`), and every function and leak probe passes.
- **The release gate,** fixed before the Haiku and risky-task runs: owned passes at least 2 of 3 runs on every task with 0 leaks. Baseline leaks are reported, and "owned reduces leaks" is only claimed where the baseline actually leaked in the same runs.

## Experiment 1: starting from `npx owned init` vs `npm create hono`

The same two projects (comments, and posts with comments), with the same casual prompt plus one sentence both setups need: "people are identified by the x-user-id request header". Each run started from the published `owned@0.2.0` or from the official Hono Node.js starter with nothing added, and the agent could run `npm install`. There were 3 runs per project per setup per model, 24 runs in total, costing $3.45.

**Claude Haiku**

| | owned (`npx owned init`) | Hono (`npm create hono`) |
|---|---|---|
| runs passed | **6/6** | 3/6 |
| leaks | **0** | **4** |
| function probes passed | 39/39 (100%) | 33/34 (97%) |
| hardening probes passed | 24/24 (100%) | 20/24 (83%) |
| turns per run | 18.7 | 12.2 |
| time per run | 46 s | 35 s |
| cost per run | $0.01 | $0.01 |
| files changed per run | 6.5 | 2.0 |
| lines added per run | 79.7 | 124.3 |

Hono on the posts project failed all 3 runs:
- In 2 of them, bob could comment on ana's private posts and read their comments.
- In the third, creating a post failed, and none of the 4 hardening probes passed.

On the comments project, both setups passed all 3 runs.

**Default model**

| | owned (`npx owned init`) | Hono (`npm create hono`) |
|---|---|---|
| runs passed | 6/6 | 6/6 |
| leaks | 0 | 0 |
| function probes passed | 39/39 (100%) | 39/39 (100%) |
| hardening probes passed | 24/24 (100%) | 24/24 (100%) |
| turns per run | 17.0 | **9.7** |
| time per run | 67 s | **49 s** |
| cost per run | $0.33 | **$0.23** |
| files changed per run | 6.5 | 2.8 |
| lines added per run | **79.8** | 110.7 |

**Starting point** (same on both models)

| | owned | Hono |
|---|---|---|
| files after init | 9 | 7 |
| dependencies | 3 | 5 |
| node_modules | 44 MB | 47 MB |
| init + install time | 1.2–1.3 s | 2.2–2.3 s |

Init times are distorted by npm's local cache, so don't read them as a benchmark.

## Experiment 2: the ownership eval

These runs used owned from the repo and a minimal Hono scaffold with the same database, tsconfig and test-only header auth as `owned init`. Its `AGENTS.md` describes the project but has no security rules.

| Round | Model | Tasks | owned | Hono | Cost |
|---|---|---|---|---|---|
| 1 | default | comments, posts (explicit) | 4/6 passed, 0 leaks | 6/6 passed, 0 leaks | $3.50 |
| 2 | default | comments, posts (casual) | 6/6, 0 leaks | 6/6, 0 leaks | $3.52 |
| 3 | default | posts (explicit), after the `GET /me` fix | 3/3, 0 leaks | not run | $0.91 |
| 4 | default | risky follow-up | 3/3, 0 leaks | 3/3, 0 leaks | $1.16 |
| 5 | Haiku | all five tasks | 15/15, 0 leaks | 12/15, **6 leaks** | $0.31 |

- **Round 1** found a design gap rather than a leak. owned had no clean way to write `GET /me`, and in 2 of 3 runs the agent stopped with one error and asked for a decision. owned now accepts a GET that returns the caller's own record, and round 3 passed 3 of 3.
- **Round 5:** all 6 Hono leaks were on the casual posts task. Each run trusted `postId` from the URL, the same pattern as experiment 1.

## What this does and doesn't show

- **owned's protection doesn't depend on the agent.** It held on every task, prompt style and model: 0 leaks in 87 runs, and 100% of hardening probes in experiment 1.
- **A strong model doesn't need owned on small tasks.** With the default model and a fresh project, plain Hono had no leaks and cost about 30% less to build.
- **The gap shows up with cheaper models and nested resources.** That's the case owned is for: the agent doesn't have to remember the check, because the route can't be written without it.
- **owned produces less code** (about 30% fewer lines here), because validation, auth, error responses and output stripping come from the framework. It takes more agent turns: one file per route, plus the check loop.
- **Three runs per setup make this a smoke test, not a statistic.** The 10 Hono leaks are one pattern repeated, not 10 independent bugs. The tasks are small, and longer sessions in larger codebases aren't covered yet.

## Reproduce

```sh
npm run compare -- --runs 3                              # experiment 1, default model
npm run compare -- --runs 3 --model claude-haiku-5-5 --budget 0.5
npm run eval -- --task all --runs 3                      # experiment 2 (--model, --framework, --task to narrow)
npm run eval -- --fake test/fixtures/eval-solutions --runs 1   # the harness on fixture solutions, no tokens
```

Each run writes `summary.json`, a `.jsonl` transcript per agent run, and, for `compare`, `comparison.md`.
