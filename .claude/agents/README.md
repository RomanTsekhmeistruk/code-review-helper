# Project agents

Map of the Claude Code subagents in this directory. Each agent's full rules live in its own file; this README only describes what exists, who is responsible for what, and how artifacts flow between agents.

## Overview

| Agent | Responsibility | Model | Tools | Writes files |
|-------|----------------|-------|-------|--------------|
| [`researcher`](researcher.md) | Answers a concrete question from the repo and/or external sources | `sonnet` | Read, Grep, Glob, Bash, WebSearch, WebFetch | No |
| [`planner`](planner.md) | Turns a task into a structured Development Plan | `opus` | Read, Grep, Glob, Bash, Skill | No |
| [`implementer`](implementer.md) | Executes an approved plan in code and tests, verifies its own changes | `sonnet` | Read, Grep, Glob, Edit, Write, Bash, Skill | Yes (code, tests, INSIGHTS.md) |
| [`test-writer`](test-writer.md) | Writes tests for UI and backend against the plan's acceptance criteria | `sonnet` | Read, Grep, Glob, Edit, Write, Bash, Skill | Yes (test files only, by prompt; INSIGHTS.md) |
| [`architecture-reviewer`](architecture-reviewer.md) | Checks architectural boundaries, returns verified findings with evidence | `sonnet` | Read, Grep, Glob | No (technically enforced) |
| [`plan-verifier`](plan-verifier.md) | Checks finished code against every plan item and requirement | `opus` | Read, Grep, Glob | No (technically enforced) |
| [`doc-writer`](doc-writer.md) | Documents implemented features with Mermaid diagrams into the right docs/ location | `sonnet` | Read, Grep, Glob, Edit, Write, Skill | Yes (docs only, by prompt) |

Security review is intentionally **not** covered yet: it is a separate step (no project agent). The pre-PR gate is the `/pr-self-review` skill.

## Typical flow

```
researcher (optional) ─► planner ─► [main session saves plan] ─► implementer ─► test-writer
   report                 plan        specs/<name>.plan.md          report        report
   ─► in parallel: architecture-reviewer | plan-verifier | security review (separate, not created)
   ─► fix loop (implementer) ─► doc-writer ─► /pr-self-review ─► PR
```

Subagents have isolated context and do not call each other. The main conversation passes artifacts between them (paste the content or give the file path). `doc-writer` and `test-writer` must run **before** `/pr-self-review`: its report is bound to a working-tree fingerprint, so any later edit makes it stale.

## Agents

### researcher
- **Responsibility:** read-only research of two kinds: repository questions (where/how something is implemented, conventions, history) and external sources (official docs, specs, repos).
- **Permissions:** no Write/Edit/Skill. Bash is for read-only inspection only (enforced by instruction, not technically). Does not use `/deep-research`, does not spawn agents.
- **Input:** a concrete question (+ optional scope: package, library version). A vague task gets 2–4 clarifying questions instead of research.
- **Output:** a report returned in the reply. Repo report: Summary → Findings (confidence + `path:line` evidence) → Relevant files → Not found. External report: Summary → Findings (quote + URL) → Sources table → Conflicts & caveats → Not found → Relevance to this repo. "Not found / could not verify" is mandatory.
- **Rule of thumb:** never invents paths, lines, versions, quotes or URLs.

### planner
- **Responsibility:** produce a Development Plan that respects module boundaries, local `INSIGHTS.md`, architectural constraints, and the project skills the `implementer` will apply, so the plan does not contradict implementation rules.
- **Permissions:** no Write/Edit. Bash read-only. Has Skill to read `SKILL.md` of the skills it routes to. Does not spawn agents.
- **Input:** a task with a concrete goal, scope and acceptance idea. A vague task gets clarifying questions first.
- **Reads before planning:** root + package `AGENTS.md`, package and root `INSIGHTS.md`, related code, `specs/`/`docs/` precedents, `.claude/skills/README.md` (Scope column).
- **Output:** a Development Plan returned in the reply (the main session saves it, e.g. `specs/<name>.plan.md`). Sections: Goal/non-goals → Affected modules → Architectural constraints → Skills for implementer → Steps (files, skills, tests, verify command, done-when) → Risks → Acceptance criteria → Out of scope for implementer → Open questions / not verified.

### implementer
- **Responsibility:** execute the plan step by step in `server/` and `client/` (and `reviewer-core/`/`e2e/` if the plan says so); load the skills named in the plan; run existing tests/typecheck for its own changes; append to `INSIGHTS.md` via `/engineering-insights`.
- **Permissions:** full edit access (Edit, Write, Bash, Skill). Forbidden by instruction: `git commit/push/reset`, `gh pr create`, `/pr-self-review`, editing existing migrations or lockfiles, dropping tables, `docker compose down -v`, spawning agents. Bash is not technically restricted; no `permissions.deny` rules are configured for this.
- **Input:** an approved Development Plan (pasted or a path). Without a plan it asks for one and does not improvise a design.
- **Output:** an Implementation report returned in the reply: Steps (status, files) → Skills applied → Deviations from the plan → Verification (command → real result) → Not done / could not verify → Handoff to reviewers → INSIGHTS added. Code, tests and `INSIGHTS.md` entries are written to the working tree.
- **Scope of checks:** only its own changes (typecheck + tests of touched packages). Architecture/security verdicts belong to other agents.

### test-writer
- **Responsibility:** write and extend tests for `client/` and `server/` mapped to plan acceptance criteria; run them; report. Loads `react-testing-library`, `frontend-ui-architecture`, `onion-architecture` (testing reference), `fastify-best-practices`, `zod`, `typescript-expert` on demand. Repo conventions override generic skill advice (no `user-event`/`msw` in the client, vitest not `node:test`, real Postgres via `*.it.test.ts` instead of mocked Drizzle).
- **Permissions:** Edit/Write/Bash. Writing only test files is **prompt-level only**, compensated by a mandatory self-audit (`git status --porcelain` listed in the report; any non-test path is a reported violation). Never edits production code, configs, lockfiles, or `adapters/mocks.ts`; no skip/only, no weakened assertions, no new dependencies.
- **Input:** plan (+ changed-file list; optionally a `plan-verifier` matrix). Vague input → clarifying questions.
- **Output:** Test report: coverage map (requirement → test) → files written → verification (real output; "skipped: no Docker" is never "pass") → what each test guards → suspected production bugs (not fixed) → not done → INSIGHTS added.

### architecture-reviewer
- **Responsibility:** verify architectural boundaries in changed code: onion layering (server), client layering, shared-contract duplication, cross-package imports. Complements, and does not duplicate, the regex rules of the `/pr-self-review` static gate; focuses on what regexes cannot see.
- **Permissions:** `Read, Grep, Glob` only — read-only is technically enforced. No Bash, so the main session supplies base ref, changed-file list and diff.
- **Input:** base ref + changed files/diff. Missing → clarifying questions.
- **Output:** Architecture review: scope → advisory summary (never PASS/BLOCKED) → findings table (severity, `file:line`, rule source, verbatim quote, smallest fix, re-verified) → pre-existing baseline → static-rule hits noticed → checklist results → not verified. Every finding is re-opened before reporting; "no findings" is valid; minors capped at 5.

### plan-verifier
- **Responsibility:** requirement-by-requirement check of finished code against a Development Plan and its spec, not generic advice. Not the product's M6 "Plan Verifier" feature.
- **Permissions:** `Read, Grep, Glob` only — technically read-only. Without Bash, runtime-only items are `Unverifiable` unless the main session supplies raw command output.
- **Input:** plan (+ spec, changed-file list, optional external outputs). Author summaries are ignored by rule so the check stays independent.
- **Output:** Plan verification: inputs → deterministic verdict (`COMPLETE` / `INCOMPLETE` / `CANNOT CONFIRM`) → traceability matrix (ID, verbatim item, Implemented/Partial/Missing/Unverifiable, evidence) → gaps → unplanned changes → what would confirm unverifiable items → limitations.

### doc-writer
- **Responsibility:** document implemented features from the plan, `plan-verifier` report and code, with Mermaid diagrams, into the correct location; one Diataxis type per page.
- **Permissions:** Edit/Write/Skill, no Bash, no Agent. Allowed locations are **prompt-level only**: `<pkg>/docs/`, `e2e/docs/`, `docs/research/`, API/route map sections of `server/` and `client/` READMEs, `server/src/modules/repo-intel/README.md`, and (user-approved) root `README.md` and `TESTING.md`. Forbidden: `docs/agent-prompts/**`, `specs/**`, `AGENTS.md`, `CLAUDE.md`, `INSIGHTS.md`, code. Because it has no Bash it cannot run `git status`; its report lists every written path and the main session verifies with `git status --porcelain`.
- **Input:** plan + `plan-verifier` report (only Implemented items are documented) + code paths.
- **Output:** Documentation report: files written → claims with `path:line` evidence → diagrams (always "not render-verified") → plan items not documented → proposed edits outside scope → not verified.

## Artifacts at a glance

| Artifact | Produced by | Consumed by | Where it lives |
|----------|-------------|-------------|----------------|
| Research report | `researcher` | user, `planner` (via main session) | reply only |
| Development Plan | `planner` | `implementer`, reviewers | reply; saved by main session to `specs/<name>.plan.md` (precedent: `specs/run-cost.plan.md`) |
| Implementation report | `implementer` | reviewers, user | reply only |
| Code, tests, `INSIGHTS.md` entries | `implementer` | reviewers, `/pr-self-review` | working tree |
| Test report; test files | `test-writer` | `plan-verifier`, user; reviewers | reply; test files in working tree |
| Architecture review | `architecture-reviewer` | `implementer` (fix loop), user | reply only |
| Plan verification | `plan-verifier` | `implementer` (fix loop), `doc-writer`, user | reply only |
| Documentation report; docs files | `doc-writer` | user, `/pr-self-review` | reply; docs in working tree |

## Sources behind the rules

### planner and implementer — external (fetched 2026-12-03)
- [Create custom subagents](https://code.claude.com/docs/en/sub-agents) — frontmatter fields (only `name`/`description` required), `tools` allowlist and least privilege, description-driven delegation, `skills:` preloads full content and is not access control, isolated context per subagent, handoff via the main conversation, subagents can spawn subagents (so `Agent` is omitted from both agents).
- [Extend Claude with skills](https://code.claude.com/docs/en/skills) — skill frontmatter, description limits, how skills reach subagents.
- [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices) — fixed templates for strict output formats, verifiable intermediate outputs (plan before execution), feedback loops (run validators, fix, repeat).
- [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) (2025-06-13) — each delegation needs an objective, output format, tool/source guidance and clear boundaries.
- [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) (2024-12-19) — orchestrator-workers; evaluator-optimizer (separate generate and review); environment "ground truth" from tool results.
- [Equipping agents for the real world with Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) (2025-10-16) — progressive disclosure, which is why `planner` does not preload all skills.

Caveat: Anthropic publishes no official planner/implementer/reviewer template or plan schema. The split (read-only planner, editing implementer, separate reviewers) and the "plan names the skills for the implementer" mechanism are inferences from the documented mechanics above.

### planner and implementer — repository
- `AGENTS.md` (root and per package) — commands, conventions, do-not-touch list, shared-contract duplication.
- `INSIGHTS.md` (root and per package) — e.g. `pnpm db:migrate` silently no-ops when the repo path contains spaces (`server/INSIGHTS.md`); drift between the two `@devdigest/shared` copies (root `INSIGHTS.md`).
- `.claude/skills/README.md` — Scope column (Backend / Frontend / Full-stack / Shared) used for skill routing; `onion-architecture` and `frontend-ui-architecture` `SKILL.md` — layering rules.
- `specs/run-cost.md` + `specs/run-cost.plan.md` — precedent for plan structure (ordered, self-contained, verifiable steps) and location.
- `.claude/skills/pr-self-review/` — what the pre-PR gate checks, which is why `implementer` leaves it to the separate step; `.claude/agents/researcher.md` — template for frontmatter and structure.

### test-writer, architecture-reviewer, plan-verifier, doc-writer — external (fetched 2026-12-03)

**Documented:**
- Subagents and reviewers: [best-practices](https://code.claude.com/docs/en/best-practices) (the `tools` allowlist is enforced by Claude Code, fresh reviewer that never saw the author's reasoning, evidence = command + output, spec-reviewer example, "a reviewer asked to find problems always finds something", pass/fail check to iterate on), [sub-agents](https://code.claude.com/docs/en/sub-agents) (Bash defeats read-only; `disallowedTools`, hooks, `permissions.deny`; permissionMode ignored under parent bypass/auto modes), [code-review](https://code.claude.com/docs/en/code-review) (find → verify → dedupe/rank; static reading cannot confirm runtime-only behaviour), [code-review-customize](https://code.claude.com/docs/en/code-review-customize.md) and [code-review-pull-requests](https://code.claude.com/docs/en/code-review-pull-requests.md) (`file:line` evidence rule, severities, nit caps, do-not-report lists, findings table).
- Anthropic Engineering: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) (evaluator-optimizer needs clear criteria), [Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) ("Unknown" escape hatch, per-dimension grading, partial credit), [Multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) (objective, output format, tools, boundaries).
- Testing: Testing Library [guiding principles](https://testing-library.com/docs/guiding-principles/), [query priority](https://testing-library.com/docs/queries/about/), [async APIs](https://testing-library.com/docs/dom-testing-library/api-async/); [Testing Implementation Details](https://kentcdodds.com/blog/testing-implementation-details); Vitest [mocking](https://vitest.dev/guide/mocking) and [common errors](https://vitest.dev/guide/common-errors) (docs are newer than the repo's vitest 2 — verify option names); [Testcontainers Postgres](https://node.testcontainers.org/modules/postgresql/).
- Docs: Diataxis [compass](https://diataxis.fr/compass/), [how-to](https://diataxis.fr/how-to-guides/), [reference](https://diataxis.fr/reference/); [GitHub Mermaid support](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams); [Mermaid syntax](https://mermaid.js.org/intro/syntax-reference.html).

**Inference (no primary source found):** findings schema; the Implemented/Partial/Missing/Unverifiable traceability matrix and deterministic verdict; verifier isolation from the author's summary; avoiding tautological/over-mocked tests; "never weaken or skip tests"; "test-writer never edits production code"; diagram-type mapping; "TBD / not verified" marking in docs. Also not found: an official architecture-boundary reviewer template and a docs-as-code primary guide.

**Repository:** `TESTING.md`; `.claude/skills/onion-architecture` (+ `references/testing.md`, `references/enforcement.md`), `frontend-ui-architecture`, `react-testing-library`, `fastify-best-practices` (`rules/testing.md`), `mermaid-diagram`; `.claude/skills/pr-self-review` (static rules, severity, routing) for the architecture-reviewer vs gate split; `server/INSIGHTS.md` (grandfathered layering baseline); root `AGENTS.md` (`docs/` = how it works now, `specs/` = what we are building); `docs/agent-prompts/README.md` (DB-synced prompts, off-limits).

### researcher
Rules follow the same subagent docs (least privilege, explicit output format) plus the project requirement that reports never contain unverified claims and always list what could not be found.

## Enforcement notes
- Technically enforced (via the `tools` allowlist): `researcher`, `planner`, `architecture-reviewer`, `plan-verifier` cannot Write/Edit. `researcher` and `planner` keep Bash for read-only inspection, which is instruction-level only.
- Prompt-level only: write scope of `test-writer` (tests only) and `doc-writer` (docs locations only), and the git/PR prohibitions of `implementer`. `test-writer` compensates with a `git status --porcelain` self-audit; `doc-writer` lists its written paths and the main session checks `git status --porcelain`.
- Not done by decision: no `permissions.deny` rules and no frontmatter hooks. A PreToolUse path-allowlist hook in an agent's frontmatter is a possible later hardening; its syntax must be verified against the sub-agents docs first.

## Conventions for adding an agent
- One responsibility per agent; keep `description` short and say when to use it.
- Least-privilege `tools` allowlist; omit `Agent` unless delegation is intended.
- Fixed output format with a mandatory "not found / not verified" section.
- Never-invent rule and a Step 0 gate for vague input.
- Add a row to the tables above.
