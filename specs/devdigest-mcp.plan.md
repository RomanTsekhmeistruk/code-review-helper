# Development Plan: DevDigest MCP server (`devdigest-mcp`)

Status: decisions approved by the user, implementation not started.

## Decisions (approved)
1. Tool schemas: plain JSON Schema via the SDK's `fromJsonSchema<T>()`. Zod 3 only for parsing API responses and reusing `@devdigest/shared`. No `zod/v4` in repo code. Zod 4 exists only as a transitive SDK dependency. Tests keep JSON Schema and TS types in sync.
2. Location: new top-level `mcp/` (npm, own lockfile, package `@devdigest/mcp`, bin `devdigest-mcp`).
3. Run status is folded into `get_findings` (no 5th tool).
4. New server endpoint `GET /repos/:id/conventions` (server side keyed by internal repo id). The MCP tool takes `repo` ("owner/repo"), see decision 12.
5. `/pr-self-review` gate is NOT extended to `mcp/`.
6. `run_agent_on_pr` has both `confirm` and `dry_run`. Effective dry run = `confirm !== true || dry_run === true`. A POST is sent only when `confirm === true && dry_run !== true`.
7. `get_blast_radius` is not registered and has no stub; added in M4 (documented in Step 9).
8. SDK: `@modelcontextprotocol/server` v2 (spec 2026-07-28), `serveStdio` with `legacy: 'serve'`.
9. Conventions module gets a small `ports.ts` (`ConventionsStore` interface) plus a mock in `server/src/adapters/mocks.ts` (onion rule 8: unit tests need a fake; `ContainerOverrides` has no `conventionsRepo`, and the `intent` precedent takes the whole container, which does not give a Docker-free unit test).
10. "Latest review per agent" selection in `get_findings` stays in the MCP adapter (presentation-side shaping) so the existing `GET /pulls/:id/reviews` used by the UI is untouched. Trade-off: if another consumer needs it, move it server-side via query params and delete the MCP copy.
11. `confirm`/`dry_run` is enforced by the MCP server, NOT by the Fastify API: a direct `POST /pulls/:id/review` bypasses it. Docs must say "MCP-side gate", not "server-side".

12. (Added after tool-schema review) No tool exposes internal uuids for PRs/repos, so the model could not obtain `pr_id`/`repo_id`. Resolved: tools take human references: `pr = "owner/repo#number"` and `repo = "owner/repo"`. The MCP adapter (`mcp/src/resolve.ts`) resolves them via `GET /repos` (match `full_name`) and `GET /repos/:id/pulls` (match `number`). Agent ids and run ids stay uuids. No extra tool (no `list_pull_requests`). Exact tool definitions: [devdigest-mcp.md](devdigest-mcp.md). `list_agents` has no `response_format` (`include_prompt` controls size).

## Boundaries (MCP adapter vs business logic)
`mcp/` is outside the onion rings: a separate process and an HTTP client of the API, like the browser UI. It never imports `server/src/modules/**`, never touches the DB. It takes only `@devdigest/shared` contracts (server copy, via tsconfig alias) and `wrapUntrusted` from `@devdigest/reviewer-core/prompt` (type-only import of shared, no extra deps).
- In `mcp/`: MCP protocol, tool schemas/annotations/instructions, response shaping (limit/omitted/concise-detailed/hints), `wrapUntrusted`, error mapping to `isError`, confirm/dry_run.
- On the server: agents, reviews, findings, runs, rate limits, conventions, repo-intel, DB access, workspace scoping, `AppError`.

## Changes outside `mcp/`
| Area | Change | Files |
|---|---|---|
| Presentation | route `GET /repos/:id/conventions` (params `IdParams`, querystring `limit`<=50, `samples`<=30) | `server/src/modules/conventions/routes.ts`, `server/src/modules/index.ts` |
| Domain/contract | `RepoConventions` (Zod 3), server copy only, no client mirror | `server/src/vendor/shared/contracts/knowledge.ts` |
| Application | `ConventionsService` (workspace check -> `NotFoundError`; reads store + `container.repoIntel`) | `server/src/modules/conventions/service.ts` |
| Port | `ConventionsStore` interface | `server/src/modules/conventions/ports.ts` |
| Infrastructure | `ConventionsRepository` (Drizzle; reads `repos` itself, no facade exists; maps null -> ''/0) | `server/src/modules/conventions/repository.ts` |
| Mocks | in-memory `ConventionsStore` | `server/src/adapters/mocks.ts` |
| Composition root | lazy getters `conventionsRepo`, `conventions` | `server/src/platform/container.ts` |
| Server config | none (no env, no ports, no migrations) | - |
| Root | `.mcp.json`, specs, `AGENTS.md` Map, `README.md`, `TESTING.md` | root |
| Scripts | none; `scripts/dev.sh` unchanged; `pr-self-review` not extended | - |
| CI | new `.github/workflows/mcp.yml`; existing server workflows already watch `server/**` | `.github/workflows/` |
| Tests | unit `conventions-service.test.ts` (uses mock store), integration `conventions.it.test.ts` | `server/test/` |

Not checked: whether existing server tests snapshot the module registry or route list.

## Tools
| Tool | Backed by | Notes |
|---|---|---|
| `list_agents` | `GET /agents` | no `system_prompt` unless `include_prompt`; readOnly |
| `run_agent_on_pr` | `POST /pulls/:id/review` (input `pr` = owner/repo#number, resolved in adapter) | dry run by default; returns only run ids + poll hint; readOnlyHint false, idempotentHint false |
| `get_findings` | `GET /pulls/:id/reviews` + `/runs` (input `pr`, resolved in adapter) | latest review per agent, `min_severity=WARNING`, `limit=15`, `total_matching`/`omitted`, run statuses, `run_ids` filter |
| `get_conventions` | new `GET /repos/:id/conventions` (input `repo` = owner/repo, resolved in adapter) | `extractor: 'not_available'` until M2; returns sample file paths |

## Constraints
- Not a monorepo: aliases only (`@devdigest/shared` -> server copy, `@devdigest/reviewer-core/*`), `zod` aliased to `mcp/node_modules/zod` (reviewer-core precedent).
- New server code follows onion-architecture (routes -> service -> repository, wired in `container.ts`, registered in `modules/index.ts`); route validation via `schema`; `AppError` subclasses; `*.it.test.ts` for tests using `pg.ts`.
- stdout carries only MCP JSON-RPC; logs to stderr; no `console.log` in `mcp/src`.
- Base URL loopback-only; never send `Origin`; no secrets in `.mcp.json`.
- Untrusted text (PR title, finding title/rationale/suggestion, convention rule/snippet, agent prompt) wrapped with `wrapUntrusted`.
- Descriptions and `instructions` < 4096 chars, key text first; no JSON duplicated in text and structuredContent.
- Rate limits: 10 review starts/min, 120 req/min.
- No new tables/migrations; do not touch existing migrations or lockfiles by hand.

## Steps
0. Spec `specs/devdigest-mcp.md` recording these decisions (mermaid diagram). Skill: mermaid-diagram.
1. Scaffold `mcp/` (package.json, tsconfig with aliases, vitest config, AGENTS.md/CLAUDE.md/README/INSIGHTS/docs/specs). Verify `npm ls zod` (top-level 3.25, nested 4 under SDK) and typecheck. Skills: typescript-expert, zod.
2. Server: `RepoConventions` contract in `knowledge.ts`; `modules/conventions/{ports,repository,service}.ts`; mock store in `adapters/mocks.ts`; container getters; unit tests with the mock store (empty table, degraded facade, unknown repo, `getIndexState` throwing -> `index_status: null`). null evidence/confidence mapped to ''/0 (to confirm). Skills: onion-architecture, drizzle-orm-patterns, zod.
3. Server: route `GET /repos/:id/conventions` (limit<=50, samples<=30), register module, README API map, `conventions.it.test.ts`. Skills: fastify-best-practices, onion-architecture.
4. MCP core: FIRST read `server/src/modules/repos/routes.ts`, `pulls/routes.ts` and their contracts to confirm `full_name`, `number` fields, filters and pagination (unverified so far); then `resolve.ts` (`repo`/`pr` ref -> internal ids via `GET /repos` and `GET /repos/:id/pulls`, optional ~60 s in-memory cache to save requests under the 120/min limit, actionable not-found errors listing up to 10 known repos); config (loopback guard), api-client (timeouts, typed errors: down/404/429, no Origin), schemas via `fromJsonSchema`, format helpers (`ok`/`fail`/untrusted/truncate), stderr logger; unit tests. Skills: typescript-expert, zod, security.
5. Tools `list_agents`, `get_conventions` exactly as in `specs/devdigest-mcp.md` (`get_conventions` takes `repo` "owner/repo", resolved via `resolve.ts`; conventions rule/snippet wrapped untrusted) + in-memory client tests (exactly 4 tools, annotations, description length, definitions match the spec, no system_prompt by default, API-down isError, unknown repo -> actionable isError, empty extractor wording).
6. Tool `run_agent_on_pr` exactly as in the spec (`pr` "owner/repo#number" resolved via `resolve.ts`, `agent_id` uuid or `all`, `confirm`, `dry_run`); tests assert no POST without confirm or with dry_run, exactly one correct POST (with the resolved internal PR id) with confirm, 404/429 mapping, unknown repo/PR -> actionable isError, missing agent_id/all -> isError, PR title wrapped untrusted.
7. Tool `get_findings` exactly as in the spec (`pr` resolved via `resolve.ts`) + `findings-select.ts` (latest per agent, severity/category filters, limit/omitted, run_ids, still-running hint, "no reviews yet" non-error); pure and in-memory tests; output echoes `pr` ref, not internal ids.
8. `server.ts` (short `instructions`), `index.ts` (`serveStdio`), root `.mcp.json` (verify exact launch command keeps stdout clean and resolves paths), stdio smoke test (every stdout line is JSON-RPC; tools/list has 4, no `get_blast_radius`). Manual check: Claude Code `/mcp`, seeded PR #482.
9. Docs only: how to add `get_blast_radius` in M4 (route over `repoIntel.getBlastRadius`, contract, `registerTool`, `listChanged` + `sendToolListChanged()` only if registered dynamically, update smoke test).
10. CI `.github/workflows/mcp.yml`; update TESTING.md, root AGENTS.md Map, README table, `mcp/README.md`.
11. `/engineering-insights` for `mcp/`, `server/`, root.

## Acceptance criteria
- `mcp/` typechecks and tests pass with npm; own lockfile.
- `tools/list` = exactly the 4 tools, explicit annotations, no blast-radius stub.
- No POST without `confirm: true`, none when `dry_run: true`.
- `get_findings` bounded with narrowing hints; `list_agents` omits prompts by default.
- Tools accept `pr` ("owner/repo#number") and `repo` ("owner/repo"), never internal PR/repo uuids; unknown repo/PR gives an actionable `isError` (tests with a faked API).
- Tool definitions (names, descriptions, input/output schemas, annotations) match `specs/devdigest-mcp.md` exactly (asserted via `tools/list`).
- Untrusted fields delimited; errors are `isError` with actionable text.
- stdout JSON-RPC only (smoke test); loopback-only URL; no secrets in `.mcp.json`.
- `GET /repos/:id/conventions` implemented per onion rules, 404 for unknown repo, tests pass.
- `grep -rn "zod/v4" mcp/src server/src` is empty.
- CI and docs updated; manual Claude Code check passes; insights recorded.

## Risks / unverified
- Server-side confirm cannot stop a model from passing `confirm: true` itself; keep the client permission prompt. `confirm` is NOT human approval: do not auto-approve `mcp__devdigest__run_agent_on_pr`; a direct API call bypasses the gate; `all:true` multiplies paid runs, bounded only by the API's 10 starts/min (docs-only decision, no confirm_token).
- GitHub Actions in `.github/workflows/mcp.yml` are not pinned by SHA (not verifiable offline).
- Exact `.mcp.json` launch command (tsx + tsconfig paths, cwd) unverified.
- Whether Claude Code negotiates spec 2026-07-28 is unverified; `legacy: 'serve'` covers both.
- `fromJsonSchema` default validator verified only from typings.
- Ref resolution depends on unverified API details: `full_name` on repos, `number` on pulls, pagination of `GET /repos/:id/pulls` (a PR beyond page 1 could be "not found"). Each poll of `get_findings` costs extra requests without the cache; two repos with the same `owner/repo` cannot occur per workspace but verify. Fallback if the API lacks what is needed: add a small server lookup route (decision needed then).
- `mcp/` compiles `server/src/vendor/shared` under its own tsconfig; server uses `moduleResolution: Bundler`. Confirm `reviewer-core/tsconfig.json` (the copy source) matches; Step 1 typecheck is the check.
- Onion rules are documentation-only (no automated import check): walk the skill's review checklist by hand for the new `conventions` module.
- Where `ReviewDto` is exported for reuse in `mcp/` and the `vendor/shared/index.ts` export style must be checked by the implementer.
- `RepoConventions` is not mirrored to `client/src/vendor/shared` (not UI-used); if M2 UI uses it, mirror by hand (that copy has drifted).
