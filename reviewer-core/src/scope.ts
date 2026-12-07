import type { Finding } from '@devdigest/shared';

/**
 * Pure scope filter. Findings the review model tagged `scope: 'out_of_scope'`
 * (relative to the derived PR intent) are dropped, EXCEPT exactly one: the most
 * serious out-of-scope finding is kept as a signal so a real defect is never
 * silenced by an (untrusted, author-derived) intent.
 *
 * "Serious" = CRITICAL, or WARNING in the `security` / `bug` categories.
 * In-scope findings (and findings without a scope) are never touched.
 */

export interface ScopeFilterResult {
  kept: Finding[];
  dropped: { finding: Finding; reason: string }[];
  /** The single out-of-scope finding that was kept (also present in `kept`). */
  signal: Finding | null;
}

const SEVERITY_RANK: Record<Finding['severity'], number> = {
  CRITICAL: 3,
  WARNING: 2,
  SUGGESTION: 1,
};

function isSerious(f: Finding): boolean {
  return f.severity === 'CRITICAL' || (f.severity === 'WARNING' && (f.category === 'security' || f.category === 'bug'));
}

/** Higher severity first, then higher confidence. */
function moreSevere(a: Finding, b: Finding): boolean {
  const ds = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (ds !== 0) return ds > 0;
  return a.confidence > b.confidence;
}

export function applyScopeFilter(
  findings: Finding[],
  opts: { enabled: boolean },
): ScopeFilterResult {
  if (!opts.enabled) return { kept: findings, dropped: [], signal: null };

  let signal: Finding | null = null;
  for (const f of findings) {
    if (f.scope !== 'out_of_scope' || !isSerious(f)) continue;
    if (!signal || moreSevere(f, signal)) signal = f;
  }

  const kept: Finding[] = [];
  const dropped: { finding: Finding; reason: string }[] = [];
  for (const f of findings) {
    if (f.scope !== 'out_of_scope' || f === signal) {
      kept.push(f);
    } else if (isSerious(f)) {
      dropped.push({ finding: f, reason: 'out of PR scope; a more serious out-of-scope signal was kept' });
    } else {
      dropped.push({ finding: f, reason: 'out of PR scope and not serious' });
    }
  }
  return { kept, dropped, signal };
}
