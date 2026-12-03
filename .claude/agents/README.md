# Project agents

Map of the Claude Code subagents in this directory. Each agent's full rules live in its own file; this README only describes what exists, who is responsible for what, and how artifacts flow between agents.

## Overview

| Agent | Responsibility | Model | Tools | Writes files |
|-------|----------------|-------|-------|--------------|
| [`researcher`](researcher.md) | Answers a concrete question from the repo and/or external sources | `sonnet` | Read, Grep, Glob, Bash, WebSearch, WebFetch | No |
| [`planner`](planner.md) | Turns a task into a structured Development Plan | `opus` | Read, Grep, Glob, Bash, Skill | No |
| [`implementer`](implementer.md) | Executes an approved plan in code and tests, verifies its own changes | `sonnet` | Read, Grep, Glob, Edit, Write, Bash, Skill | Yes (code, tests, INSIGHTS.md) |

Architecture review and security review are intentionally **not** covered here: they are separate agents/steps (not created yet). The pre-PR gate is the `/pr-self-review` skill.

## Typical flow

```
researcher (optional) ──► planner ──► [main session saves plan] ──► implementer ──► reviewers (separate)
   report                  plan          specs/<name>.plan.md         report         arch / security / pr-self-review
```

Subagents have isolated context and do not call each other. The main conversation passes artifacts between them (paste the content or give the file path).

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

## Artifacts at a glance

| Artifact | Produced by | Consumed by | Where it lives |
|----------|-------------|-------------|----------------|
| Research report | `researcher` | user, `planner` (via main session) | reply only |
| Development Plan | `planner` | `implementer`, reviewers | reply; saved by main session to `specs/<name>.plan.md` (precedent: `specs/run-cost.plan.md`) |
| Implementation report | `implementer` | reviewers, user | reply only |
| Code, tests, `INSIGHTS.md` entries | `implementer` | reviewers, `/pr-self-review` | working tree |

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

### researcher
Rules follow the same subagent docs (least privilege, explicit output format) plus the project requirement that reports never contain unverified claims and always list what could not be found.

## Conventions for adding an agent
- One responsibility per agent; keep `description` short and say when to use it.
- Least-privilege `tools` allowlist; omit `Agent` unless delegation is intended.
- Fixed output format with a mandatory "not found / not verified" section.
- Never-invent rule and a Step 0 gate for vague input.
- Add a row to the tables above.
