import type { FindingRecord, ReviewRecord, RunSummary } from '@devdigest/shared';
import type { Category, Severity } from './schemas.js';

/** Pure selection/shaping of reviews and runs for `get_findings` (no I/O). */

// Intentional duplicate (mcp must not import reviewer-core internals). Keep in sync with
// reviewer-core/src/scope.ts:20 (SEVERITY_RANK) and reviewer-core/src/output/to-review.ts:23 (SEV_RANK).
export const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 3, WARNING: 2, SUGGESTION: 1 };

export interface SelectOptions {
  runIds?: string[] | undefined;
  agentId?: string | undefined;
  minSeverity: Severity;
  categories?: Category[] | undefined;
  limit: number;
}

export interface SelectedFinding {
  finding: FindingRecord;
  agentName: string;
}

export interface SelectResult {
  /** Reviews considered after run_ids / agent_id / "newest per agent" selection. */
  reviewCount: number;
  runs: RunSummary[];
  findings: SelectedFinding[];
  totalMatching: number;
  omitted: number;
  /** Findings that matched the category filter but fall below min_severity. */
  belowThreshold: number;
  runningCount: number;
  /** run_ids the caller asked for that the API does not know. */
  unknownRunIds: string[];
}

const byNewest = (a: ReviewRecord, b: ReviewRecord) => b.created_at.localeCompare(a.created_at);

/** Newest `kind: 'review'` per agent (a review without an agent is its own group). */
export function latestPerAgent(reviews: ReviewRecord[]): ReviewRecord[] {
  const seen = new Set<string>();
  const out: ReviewRecord[] = [];
  for (const r of [...reviews].filter((x) => x.kind === 'review').sort(byNewest)) {
    const key = r.agent_id ?? `review:${r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function pickRuns(runs: RunSummary[], opts: SelectOptions): RunSummary[] {
  if (opts.runIds?.length) {
    const want = new Set(opts.runIds);
    return runs.filter((r) => want.has(r.run_id));
  }
  // runs arrive newest first: newest per agent + any still running
  const seen = new Set<string>();
  const out: RunSummary[] = [];
  for (const r of runs) {
    if (opts.agentId && r.agent_id !== opts.agentId) continue;
    const key = r.agent_id ?? r.run_id;
    if (seen.has(key) && r.status !== 'running') continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export function selectFindings(
  reviews: ReviewRecord[],
  runs: RunSummary[],
  opts: SelectOptions,
): SelectResult {
  let chosen: ReviewRecord[];
  if (opts.runIds?.length) {
    const want = new Set(opts.runIds);
    chosen = reviews.filter((r) => r.kind === 'review' && r.run_id != null && want.has(r.run_id));
  } else {
    chosen = latestPerAgent(reviews);
  }
  if (opts.agentId) chosen = chosen.filter((r) => r.agent_id === opts.agentId);

  const cats = opts.categories?.length ? new Set<string>(opts.categories) : null;
  const min = SEVERITY_RANK[opts.minSeverity];

  const all: SelectedFinding[] = chosen.flatMap((rv) =>
    rv.findings.map((f) => ({ finding: f, agentName: rv.agent_name ?? 'unknown' })),
  );
  const inCategory = cats ? all.filter((x) => cats.has(x.finding.category)) : all;
  const matching = inCategory
    .filter((x) => SEVERITY_RANK[x.finding.severity] >= min)
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.finding.severity] - SEVERITY_RANK[a.finding.severity] ||
        b.finding.confidence - a.finding.confidence ||
        a.finding.file.localeCompare(b.finding.file) ||
        a.finding.start_line - b.finding.start_line,
    );

  const shown = matching.slice(0, opts.limit);
  const picked = pickRuns(runs, opts);
  const known = new Set(runs.map((r) => r.run_id));
  return {
    reviewCount: chosen.length,
    runs: picked,
    findings: shown,
    totalMatching: matching.length,
    omitted: matching.length - shown.length,
    belowThreshold: inCategory.length - matching.length,
    runningCount: picked.filter((r) => r.status === 'running').length,
    unknownRunIds: (opts.runIds ?? []).filter((id) => !known.has(id)),
  };
}
