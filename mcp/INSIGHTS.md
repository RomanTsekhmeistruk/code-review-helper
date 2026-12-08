# Insights — mcp

Dated discoveries and decisions. Not loaded by default.
Promote an entry to `mcp/AGENTS.md` → Gotchas only if dropping it would make Claude err.

## 2026-12-07 — [Decision] SDK v2 + `fromJsonSchema`, Zod 3 stays at top level
`@modelcontextprotocol/server` 2.x (and `/client`, used only for in-memory tests) depend on Zod 4 internally; `npm ls zod` shows 3.25 at top level and 4.x nested under the SDK. Tool schemas are plain JSON Schema via `fromJsonSchema<T>()` (typed with hand-written interfaces), so no `zod/v4` import is needed and `@devdigest/shared` keeps one Zod 3 instance (alias `zod` -> `mcp/node_modules/zod`). Rejected: Zod 4 schemas for tools (would need a second Zod in repo code).
Evidence: mcp/src/schemas.ts, mcp/tsconfig.json

## 2026-12-07 — [Pattern] Spec-driven `tools/list` test and a cwd-independent launcher
`test/tools-list.test.ts` parses `specs/devdigest-mcp.md` (Description line, Annotations line, first two ```json blocks per `### N.` section) and compares them with `tools/list`, so the spec cannot drift from code; keep that section format. `bin/devdigest-mcp.mjs` registers tsx with `tsconfig.json` via `tsx/esm/api` so path aliases (`@devdigest/shared`, `@devdigest/reviewer-core/*`) resolve at runtime from any cwd; `.mcp.json` just runs `node mcp/bin/devdigest-mcp.mjs`.
Evidence: mcp/test/tools-list.test.ts, mcp/bin/devdigest-mcp.mjs

## 2026-12-07 — [Context] Data is only in `structuredContent`; text is a short summary
Per the spec the tool text does not repeat ids/JSON. A client that shows only `content[].text` to the model would not see agent ids or run ids; verify in Claude Code `/mcp` + a real call before relying on it (if it fails, add a compact id list to the text of `list_agents` / `run_agent_on_pr`).
Evidence: mcp/src/tools/list-agents.ts, mcp/src/tools/run-agent-on-pr.ts

## 2026-12-07 — [Context] Ref resolution has no pagination, but `GET /repos/:id/pulls` syncs GitHub
`GET /repos` and `GET /repos/:id/pulls` return all rows, so a miss really means unknown. But the pulls route calls GitHub (list + up to 10 diff-stat backfills) and upserts on every request, hence the 60 s cache and a single forced refetch on a miss in `Resolver`.
Evidence: server/src/modules/pulls/routes.ts:25, mcp/src/resolve.ts

## 2026-12-07 — [Decision] Short untrusted fields use `sanitizeInline`, long text `untrusted()`
Names, paths, model/provider, repo names and API error text must stay plain strings (output schema), so they go through `sanitizeInline` (strip control chars, collapse whitespace, neutralize `<untrusted` look-alikes, cap ~200). API bodies are capped at 5 MB (`maxBodyBytes`, checked via content-length and while streaming); `list_agents` is capped at 50 with `omitted`; ids in API paths use `encodeURIComponent`. `confirm` stays docs-only: it is model-supplied, not human approval.
Evidence: mcp/src/format.ts, mcp/src/api-client.ts, specs/devdigest-mcp.md (Security model)
