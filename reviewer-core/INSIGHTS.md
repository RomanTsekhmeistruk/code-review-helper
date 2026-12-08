# Insights — reviewer-core

Dated discoveries and decisions. Not loaded by default.
Promote an entry to `reviewer-core/AGENTS.md` → Gotchas only if dropping it would make Claude err.

## 2026-11-24 — Why single-pass is the studio default
Map-reduce makes one LLM call per file: slower, and one transient 5xx fails the whole run. The whole diff fits typical context windows, so the server pins `single-pass` (`server/src/modules/reviews/constants.ts`).

## 2026-11-29 — [Decision] Output language is pinned in `assemblePrompt`, not in each agent's stored prompt
Some models answered in Chinese (finding titles/rationale) when the diff or context had non-English text. The English-only rule is a shared trusted `OUTPUT_LANGUAGE_RULE` appended after `INJECTION_GUARD`, so it covers built-in, custom and CI agents and needs no DB/seed prompt edits (stored agent prompts are not rewritten). Rejected: editing each seeded prompt (custom agents would still drift). It is a prompt nudge, not a guarantee — if a model still switches language, add a language check after parsing instead of strengthening the wording.
Evidence: reviewer-core/src/prompt.ts, reviewer-core/test/prompt.test.ts

## 2026-12-03 — [Decision] Scope filter keeps exactly one serious out-of-scope finding; scope rule only with intent
`applyScopeFilter` drops `scope:'out_of_scope'` findings but keeps the single most serious one (CRITICAL, or WARNING in security/bug; ties by severity then confidence) so an author-derived (untrusted) intent can never silence a real defect. `SCOPE_RULE` is appended in `assemblePrompt` only when `intent` is passed, so the no-intent prompt stays byte-identical. Score is recomputed after the filter.
Evidence: reviewer-core/src/scope.ts, reviewer-core/src/prompt.ts

## 2026-12-07 — [Decision] `wrapUntrusted` escapes the `<` of any `<untrusted` / `</untrusted` look-alike
The old exact-match `replaceAll('</untrusted>')` was bypassable (`</UNTRUSTED>`, `</untrusted >`, `</ untrusted>`, `<untrusted source=..>`, newline inside). Now `neutralizeUntrustedTags` (regex lookahead `<(?=\s*\/?\s*untrusted)`, case-insensitive) prefixes a backslash, so `</untrusted>` still renders as `<\/untrusted>` (no existing test/snapshot changed). `label` is restricted to `[A-Za-z0-9_.:-]`. mcp reuses `neutralizeUntrustedTags` for short inline fields.
Evidence: reviewer-core/src/prompt.ts, reviewer-core/test/prompt.test.ts
