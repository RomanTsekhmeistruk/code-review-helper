# Insights — server

Dated discoveries and decisions. Not loaded by default.
Promote an entry to `server/AGENTS.md` → Gotchas only if dropping it would make Claude err.

## 2026-11-24 — Cost UI removed, pricing kept
Commits removed per-PR/run cost from the UI, but `platform/price-book.ts` and `adapters/llm/pricing.ts` (live OpenRouter prices + static fallback) remain — M1 brings the cost badge back.

## 2026-11-24 — Run trace `tool_calls` is synthetic
`run-executor.ts` builds `tool_calls` from engine chunks as `review_file` entries with evenly split duration; it is not a real tool-call log.

## 2026-11-24 — Leftovers for later milestones
`src/prompts/onboarding.system.md` and tables like `eval_*`, `ci_*`, `pr_brief`, `pr_intent`, `digests` exist for later milestones; the starter's user flow (repo → PR → review) doesn't use them.

## 2026-11-24 — Run cost is stored, not recomputed (`agent_runs.cost_usd`)
M1 restored cost as a nullable `numeric(12,6)` column written in `completeAgentRun` from the engine's `outcome.costUsd` (OpenRouter `usage.cost`, else PriceBook). Drizzle returns `numeric` as a **string** → `Number()` in `run.repo.ts`, `String()` on write. NULL means "unpriced" (failed runs, pre-M1 runs, any call without a price) and must render "—", never `$0.00`. `GET /repos/:id/pulls` sums per PR with one `GROUP BY` (SUM skips NULLs; all-NULL → `null`).

## 2026-11-25 — `pnpm db:migrate` is a silent no-op when the repo path has spaces
`src/db/migrate.ts` runs its CLI branch only if `import.meta.url === \`file://${process.argv[1]}\``. A path with spaces is URL-encoded (`%20`) in `import.meta.url`, so the check fails: exit 0, no "✓ migrations applied", nothing migrated. Symptom: new column missing → `Failed query … sum("cost_usd")` on the PR list. Check with `\d agent_runs` in psql; workaround: `pnpm exec tsx -e "import('./src/db/migrate.ts').then(m => m.runMigrations(process.env.DATABASE_URL))"` (proper fix: compare via `pathToFileURL(process.argv[1]).href`).

## 2026-11-30 — [Mistake] dependency-cruiser npm-package patterns must not be anchored under pnpm
With pnpm, imports resolve to `node_modules/.pnpm/<pkg>@<ver>…/node_modules/<pkg>/…`, so a `to.path` like `^node_modules/drizzle-orm` silently never matches (no error, rule just passes). Use an unanchored `node_modules/(drizzle-orm|fastify|postgres)/`.
Evidence: `.claude/skills/onion-architecture/references/enforcement.md`

## 2026-11-30 — [Context] Existing layering violations (baseline for an arch check)
A draft dependency-cruiser config (onion rules, not installed in `server/`) reports 12 violations on 8 edges: `modules/{pulls,settings,polling,workspace}/routes.ts` import `db/schema` + `drizzle-orm` directly; `modules/repo-intel/service.ts` imports `adapters/astgrep` and `adapters/codeindex/extract`; `adapters/{depgraph,astgrep}` import `modules/repo-intel/constants`. If the check is installed, record these as a baseline instead of failing CI.
Evidence: `.claude/skills/onion-architecture/references/enforcement.md`

## 2026-12-03 — [Mistake] Integration tests without an `openrouter` override hit the REAL classifier with the developer's key
`ReviewRunExecutor` now calls `container.intent.ensureFresh` before agents; its default model is `openrouter/deepseek-v4-flash`. `*.it.test.ts` that only override `openai`/`anthropic` fall through to `LocalSecretsProvider` (`~/.devdigest/secrets.json`): with an OpenRouter key present, a real paid call is made and `reviews.it.test` "finding actions" times out (`waitForPrRuns` 10s) in the full run (passes alone). With no key the classifier degrades instantly and all 29 pass (verified with `HOME` pointed at an empty dir). New review it-tests should inject `llm.openrouter` (MockLLMProvider with `structuredBySchema`) or a `secrets` override.
Evidence: server/test/reviews.it.test.ts:113, server/src/modules/intent/service.ts

## 2026-12-03 — [Decision] `pr_intent.intent` column kept; contract field is `summary`
Renaming the column would trigger drizzle-kit's interactive rename prompt, so `IntentRepository` maps `intent` <-> `summary`. Intent is cached by `head_sha`; `stale` is computed on read (`row.head_sha !== pull.head_sha`). Links to other hosts/repos are never fetched (`unavailable` + `external_not_fetched`); `reviews` no longer owns `pr_intent` (old `upsertIntent`/`getIntent` removed). Corrects: 2026-11-24 — Leftovers for later milestones (`pr_intent` is now used).
Evidence: server/src/modules/intent/repository.ts, server/src/modules/intent/sources.ts

## 2026-12-03 — [Context] On macOS `sed -i` needs an empty suffix
`sed -i "s|a|b|" file` silently treats the script as the backup suffix and errors; use `sed -i '' …` or a python replace when scripting edits here.
Evidence: n/a (shell behaviour)

## 2026-12-07 — [Decision] `conventions` module has a `ports.ts` and a structural mock
`ConventionsService` takes a `ConventionsStore` (port) and the `repoIntel` facade instead of the whole container, so its unit test needs no Docker. `MockConventionsStore` in `adapters/mocks.ts` satisfies the port structurally and does not import from `modules/**` (onion rule: adapters never import modules). `extractor` is `'available'` only when stored rows exist, else `'not_available'` (extractor ships in M2); null evidence/confidence map to ''/0 in the repository. `RepoConventions` is not mirrored to the client copy.
Evidence: server/src/modules/conventions/service.ts, server/src/adapters/mocks.ts

## 2026-12-07 — [Context] Global rate limit is off under `NODE_ENV=test`, so 429 is not integration-testable
`app.ts` registers `@fastify/rate-limit` only when `nodeEnv !== 'test'`; the MCP adapter's 429 mapping (Retry-After) is covered with a fake API in `mcp/`, not against the real route.
Evidence: server/src/app.ts:109

## 2026-12-08 — [Decision] Review-run it-tests get `llm` via `test/helpers/llm.ts` `reviewRunLlm`
Fixes the 2026-12-03 mistake: `reviewRunLlm(provider, structured)` always adds a mocked `openrouter` (structuredBySchema `IntentClassification`), so no review-run test can reach the network whatever is in `~/.devdigest/secrets.json`. Use it instead of hand-rolling `llm: { [provider]: ... }` in any test that starts a review run.
Evidence: server/test/helpers/llm.ts, server/test/reviews.it.test.ts
