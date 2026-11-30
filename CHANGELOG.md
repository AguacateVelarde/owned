# Changelog

## 0.2.0

Still a preview before v1.

**Breaking**

- Rule 9 is now `list-output` (it was `list-output-array`). Anything that reads `owned check --json` and matches on the rule id must use the new id.

**Added**

- A GET without a `:param` may return the caller's own record: one object with the owner field at the root, for example `GET /me` with `owner: 'id'`. The runtime checks after the handler that the owner is the caller (a 500 if not), and `owned audit` reports it as "verified in response". Such a route no longer needs `unsafe.noOwner`. `AGENTS.md` ships a `me.get.ts` template for it.
- owned is an [Agent Skill](https://agentskills.io) and a Claude Code plugin marketplace. Claude Code: `/plugin install owned --marketplace AguacateVelarde/owned`. Cursor, Codex, Gemini CLI, Copilot and other Agent Skills tools: `npx skills add AguacateVelarde/owned --skill owned`. The skill is generated from the same source as `AGENTS.md`.

**Docs**

- The README leads with the npm install, lists how to install the skill in each tool, and documents the agent eval: hidden HTTP ownership probes against plain Hono, on explicit, casual and risky-follow-up prompts.

## 0.1.0

First usable release. It is a preview: the release gate for v1, the hidden-HTTP ownership eval against plain Hono, hasn't run yet.

- `owned init` scaffolds a project that passes every check, with `AGENTS.md` and `CLAUDE.md` for coding agents.
- `owned check [--json]` enforces 17 contract rules plus `tsc --noEmit`, and every violation comes with the fix to paste.
- `owned audit` prints a per-route report: who can call it, whose data it touches, how ownership is verified, the returned fields, and every `unsafe` exception with its reason.
- `owned dev` serves the project and restarts in a fresh process on every change, never serving while an error exists.
- `owned start` serves in production and refuses to boot on any contract error.
- Runtime on Hono with a fixed pipeline: authenticate, role, input parsing (400/415/413), load, owner comparison (404 for another user's resource), handler (`httpError` for 4xx), ownership after the handler (lists filtered, creates verified), and output stripping.
- Typed `defineRoute` / `defineConfig`. `load` can't see the user, and the handler must return what `output` declares.
