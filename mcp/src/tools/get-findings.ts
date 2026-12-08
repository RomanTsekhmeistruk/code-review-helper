import { z } from 'zod';
import { ReviewRecord, RunSummary } from '@devdigest/shared';
import type { McpServer } from '@modelcontextprotocol/server';
import { GET_FINDINGS, type GetFindingsOutput } from '../schemas.js';
import { ok, untrusted, sanitizeInline } from '../format.js';
import { toToolError } from '../errors.js';
import { selectFindings, type SelectResult } from '../findings-select.js';
import type { ToolDeps } from './deps.js';

const DETAIL_MAX = 500;
const KNOWN_STATUS = new Set(['running', 'done', 'failed', 'cancelled']);

function summarize(sel: SelectResult): string {
  const parts: string[] = [];
  if (sel.reviewCount === 0) {
    parts.push('No reviews yet for this PR. Start one with run_agent_on_pr.');
  } else if (sel.totalMatching === 0) {
    parts.push(
      sel.belowThreshold > 0
        ? `No findings at the requested severity (${sel.belowThreshold} lower-severity hidden - set min_severity=SUGGESTION).`
        : 'No findings in the selected review(s).',
    );
  } else {
    // "Security: 2 CRITICAL, 3 WARNING" over the shown findings, grouped by category.
    const byCat = new Map<string, Map<string, number>>();
    for (const { finding } of sel.findings) {
      const m = byCat.get(finding.category) ?? new Map<string, number>();
      m.set(finding.severity, (m.get(finding.severity) ?? 0) + 1);
      byCat.set(finding.category, m);
    }
    const groups = [...byCat.entries()].map(
      ([cat, m]) =>
        `${cat[0]!.toUpperCase()}${cat.slice(1)}: ${[...m.entries()].map(([s, n]) => `${n} ${s}`).join(', ')}`,
    );
    const head = groups.join('; ');
    parts.push(
      sel.omitted > 0
        ? `${head} (showing ${sel.findings.length} of ${sel.totalMatching}; ${sel.omitted} omitted - raise limit or filter by category).`
        : `${head} (showing ${sel.findings.length} of ${sel.totalMatching}).`,
    );
  }
  if (sel.unknownRunIds.length > 0) {
    parts.push(`Unknown run_id(s): ${sel.unknownRunIds.length} (check the ids from run_agent_on_pr).`);
  }
  const failed = sel.runs.filter((r) => r.status === 'failed').length;
  if (failed > 0) parts.push(`${failed} run(s) failed.`);
  if (sel.runningCount > 0) {
    parts.push(`${sel.runningCount} run${sel.runningCount > 1 ? 's' : ''} still running - call again in ~10 s.`);
  }
  return parts.join(' ');
}

export function registerGetFindings(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    GET_FINDINGS.name,
    {
      description: GET_FINDINGS.description,
      annotations: GET_FINDINGS.annotations,
      inputSchema: GET_FINDINGS.inputSchema,
      outputSchema: GET_FINDINGS.outputSchema,
    },
    async (args) => {
      try {
        const pr = await deps.resolver.resolvePr(args.pr);
        const [reviews, runs] = await Promise.all([
          deps.api.get(`/pulls/${encodeURIComponent(pr.prId)}/reviews`, z.array(ReviewRecord)),
          deps.api.get(`/pulls/${encodeURIComponent(pr.prId)}/runs`, z.array(RunSummary)),
        ]);
        const sel = selectFindings(reviews, runs, {
          runIds: args.run_ids,
          agentId: args.agent_id,
          minSeverity: args.min_severity ?? 'WARNING',
          categories: args.category,
          limit: args.limit ?? 15,
        });
        const detailed = args.response_format === 'detailed';

        const out: GetFindingsOutput = {
          pr: pr.ref,
          runs: sel.runs.map((r) => ({
            run_id: r.run_id,
            ...(r.agent_name ? { agent_name: sanitizeInline(r.agent_name) } : {}),
            ...(r.status && KNOWN_STATUS.has(r.status)
              ? { status: r.status as 'running' | 'done' | 'failed' | 'cancelled' }
              : {}),
          })),
          findings: sel.findings.map(({ finding: f, agentName }) => ({
            id: f.id,
            severity: f.severity,
            category: f.category,
            title: untrusted('finding_title', f.title, 200),
            file: sanitizeInline(f.file),
            start_line: f.start_line,
            end_line: f.end_line,
            agent_name: sanitizeInline(agentName),
            ...(detailed
              ? {
                  rationale: untrusted('finding_rationale', f.rationale, DETAIL_MAX),
                  ...(f.suggestion ? { suggestion: untrusted('finding_suggestion', f.suggestion, DETAIL_MAX) } : {}),
                }
              : {}),
          })),
          total_matching: sel.totalMatching,
          omitted: sel.omitted,
        };
        return ok(summarize(sel), out as unknown as Record<string, unknown>);
      } catch (err) {
        return toToolError(err, deps.log, GET_FINDINGS.name);
      }
    },
  );
}
