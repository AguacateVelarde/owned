# Changelog

## 0.1.0

First usable release. It is a preview: the release gate for v1, the hidden-HTTP ownership eval against plain Hono, hasn't run yet.

- `owned init` scaffolds a project that passes every check, with `AGENTS.md` and `CLAUDE.md` for coding agents.
- `owned check [--json]` enforces 17 contract rules plus `tsc --noEmit`, and every violation comes with the fix to paste.
- `owned audit` prints a per-route report: who can call it, whose data it touches, how ownership is verified, the returned fields, and every `unsafe` exception with its reason.
- `owned dev` serves the project and restarts in a fresh process on every change, never serving while an error exists.
- `owned start` serves in production and refuses to boot on any contract error.
- Runtime on Hono with a fixed pipeline: authenticate, role, input parsing (400/415/413), load, owner comparison (404 for another user's resource), handler (`httpError` for 4xx), ownership after the handler (lists filtered, creates verified), and output stripping.
- Typed `defineRoute` / `defineConfig`. `load` can't see the user, and the handler must return what `output` declares.
