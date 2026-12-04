import type { IntentSource, UnifiedDiff } from '@devdigest/shared';
import {
  ALLOWED_SPEC_EXTENSIONS,
  CONFIDENCE_CAP_EMPTY_BODY,
  CONFIDENCE_CAP_UNAVAILABLE_SOURCES,
  SPEC_DIRS,
} from './constants.js';

/** Pure helpers for the intent module (no I/O). */

export interface SourceRefs {
  /** Same-repo issue numbers, priority order (closes/fixes/resolves first). */
  issues: number[];
  /** Same-repo file paths (already validated as safe, text-only). */
  repoPaths: string[];
  /** Hosts of links we deliberately do NOT fetch (never includes path/query). */
  external: string[];
}

const URL_RE = /https?:\/\/[^\s)>\]"'`]+/gi;
const CLOSING_ISSUE_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi;
const BARE_ISSUE_RE = /(?:^|[^\w&/#])#(\d+)\b/g;
const REL_PATH_RE = new RegExp(
  `(?:^|[\\s(\`'"])((?:${SPEC_DIRS.join('|')})/[\\w./@+-]+)`,
  'gi',
);

/** Reject traversal, absolute paths, NUL and non-text extensions BEFORE readFile. */
export function isSafeSpecPath(path: string): boolean {
  if (!path || path.includes('\0') || path.includes('\\')) return false;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return false;
  if (path.split('/').some((seg) => seg === '..' || seg === '')) return false;
  const lower = path.toLowerCase();
  return ALLOWED_SPEC_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function pushUnique<T>(arr: T[], v: T): void {
  if (!arr.includes(v)) arr.push(v);
}

/**
 * Find issue references, same-repo file links and external links in free text.
 * Anything not provably same-repo goes to `external` (host only) and is never
 * fetched — that closes SSRF and cross-repo data exfiltration by construction.
 */
export function extractSourceRefs(text: string, repo: { owner: string; name: string }): SourceRefs {
  const refs: SourceRefs = { issues: [], repoPaths: [], external: [] };
  const owner = repo.owner.toLowerCase();
  const name = repo.name.toLowerCase();

  for (const m of text.matchAll(CLOSING_ISSUE_RE)) pushUnique(refs.issues, Number(m[1]));

  const urls = text.match(URL_RE) ?? [];
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(raw.replace(/[.,;:!?]+$/, ''));
    } catch {
      continue;
    }
    const segs = u.pathname.split('/').filter(Boolean);
    const sameRepo =
      u.protocol === 'https:' &&
      u.hostname.toLowerCase() === 'github.com' &&
      segs[0]?.toLowerCase() === owner &&
      segs[1]?.toLowerCase() === name;
    if (sameRepo && segs[2] === 'issues' && /^\d+$/.test(segs[3] ?? '')) {
      pushUnique(refs.issues, Number(segs[3]));
    } else if (sameRepo && segs[2] === 'blob' && segs.length > 4) {
      let path: string;
      try {
        path = decodeURIComponent(segs.slice(4).join('/'));
      } catch {
        continue;
      }
      if (isSafeSpecPath(path)) pushUnique(refs.repoPaths, path);
    } else {
      pushUnique(refs.external, u.hostname.toLowerCase());
    }
  }

  // Bare `#N` / relative paths: look only at text with URLs removed.
  const plain = text.replace(URL_RE, ' ');
  for (const m of plain.matchAll(BARE_ISSUE_RE)) pushUnique(refs.issues, Number(m[1]));
  for (const m of plain.matchAll(REL_PATH_RE)) {
    const path = m[1]!.replace(/[.,;:!?]+$/, '');
    if (isSafeSpecPath(path)) pushUnique(refs.repoPaths, path);
  }
  return refs;
}

/**
 * File list + `@@` hunk headers for the classifier. Deliberately contains NO
 * diff body lines (`+`/`-` content) — only paths, counts and hunk coordinates.
 */
export function formatFileManifest(diff: UnifiedDiff, maxChars: number): string {
  const lines: string[] = [];
  let used = 0;
  let shown = 0;
  for (const f of diff.files) {
    const block = [`${f.path} (+${f.additions}/-${f.deletions})`];
    for (const h of f.hunks) {
      block.push(
        `  @@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@${h.header ? ` ${h.header}` : ''}`,
      );
    }
    const text = block.join('\n');
    if (used + text.length + 1 > maxChars) break;
    lines.push(text);
    used += text.length + 1;
    shown++;
  }
  if (shown < diff.files.length) lines.push(`… ${diff.files.length - shown} more file(s) not listed`);
  return lines.join('\n');
}

/** Clamp the LLM confidence to [0,1] and apply the deterministic ceilings. */
export function applyConfidencePolicy(
  llmConfidence: number,
  opts: { emptyBody: boolean; unavailableCount: number },
): number {
  let c = Number.isFinite(llmConfidence) ? Math.min(1, Math.max(0, llmConfidence)) : 0;
  if (opts.emptyBody) c = Math.min(c, CONFIDENCE_CAP_EMPTY_BODY);
  if (opts.unavailableCount > 0) c = Math.min(c, CONFIDENCE_CAP_UNAVAILABLE_SOURCES);
  return Math.round(c * 100) / 100;
}

/**
 * Deterministic missing-context lines derived from the sources (never from LLM
 * text), followed by the model's own entries, de-duplicated.
 */
export function buildMissingContext(sources: IntentSource[], llmMissing: string[] = []): string[] {
  const out: string[] = [];
  for (const s of sources) {
    if (s.status === 'unavailable') out.push(`${s.kind} ${s.ref} unavailable (${s.reason ?? 'unknown'})`);
    else if (s.kind === 'pr_description' && s.status === 'skipped') out.push('PR description is empty');
  }
  for (const m of llmMissing) if (m.trim() && !out.includes(m)) out.push(m);
  return out;
}
