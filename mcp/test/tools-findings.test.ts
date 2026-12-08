import { describe, it, expect, afterEach } from 'vitest';
import { connect, textOf } from './helpers/client.js';
import { baseRoutes, PR_ID, AGENT_ID, AGENT2_ID } from './helpers/fake-api.js';
import { finding, review, run } from './helpers/fixtures.js';
import { selectFindings, latestPerAgent } from '../src/findings-select.js';
import { ReviewRecord, RunSummary } from '@devdigest/shared';

let ctx: Awaited<ReturnType<typeof connect>> | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});
const sc = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;
const PR = 'acme/payments-api#482';

const routes = (reviews: unknown[], runs: unknown[]) => ({
  ...baseRoutes(),
  [`GET /pulls/${PR_ID}/reviews`]: { json: reviews },
  [`GET /pulls/${PR_ID}/runs`]: { json: runs },
});

describe('selectFindings (pure)', () => {
  const rv = (x: unknown) => ReviewRecord.parse(x);
  const rn = (x: unknown) => RunSummary.parse(x);

  it('keeps only the newest review per agent', () => {
    const list = [
      rv(review('old', { created_at: '2026-12-01T09:00:00Z', findings: [finding(1)] })),
      rv(review('new', { created_at: '2026-12-01T11:00:00Z', findings: [finding(2)] })),
      rv(review('other', { agent_id: AGENT2_ID, agent_name: 'Perf', findings: [finding(3)] })),
    ];
    expect(latestPerAgent(list).map((r) => r.id).sort()).toEqual(['new', 'other']);
  });

  it('ignores summary-kind reviews', () => {
    expect(latestPerAgent([rv(review('s', { kind: 'summary' }))])).toEqual([]);
  });

  it('severity threshold, category filter, sort and limit/omitted', () => {
    const fs = [
      finding(1, { severity: 'SUGGESTION' }),
      finding(2, { severity: 'WARNING', category: 'security', confidence: 0.9 }),
      finding(3, { severity: 'CRITICAL', category: 'security', confidence: 0.1 }),
      finding(4, { severity: 'WARNING', category: 'bug' }),
    ];
    const reviews = [rv(review('a', { findings: fs }))];
    const base = { minSeverity: 'WARNING' as const, limit: 50 };
    const r1 = selectFindings(reviews, [], base);
    expect(r1.findings.map((x) => x.finding.id)).toEqual(['f3', 'f2', 'f4']);
    expect(r1.belowThreshold).toBe(1);
    const r2 = selectFindings(reviews, [], { ...base, limit: 2 });
    expect(r2).toMatchObject({ totalMatching: 3, omitted: 1 });
    const r3 = selectFindings(reviews, [], { ...base, categories: ['security'] });
    expect(r3.findings.map((x) => x.finding.id)).toEqual(['f3', 'f2']);
    const r4 = selectFindings(reviews, [], { ...base, minSeverity: 'SUGGESTION' });
    expect(r4.totalMatching).toBe(4);
  });

  it('run_ids selects those runs reviews (even older ones) and reports unknown ids', () => {
    const reviews = [
      rv(review('a', { run_id: 'R1', created_at: '2026-12-01T09:00:00Z', findings: [finding(1)] })),
      rv(review('b', { run_id: 'R2', created_at: '2026-12-01T11:00:00Z', findings: [finding(2)] })),
    ];
    const sel = selectFindings(reviews, [rn(run('R1'))], { runIds: ['R1', 'GHOST'], minSeverity: 'WARNING', limit: 15 });
    expect(sel.findings.map((x) => x.finding.id)).toEqual(['f1']);
    expect(sel.unknownRunIds).toEqual(['GHOST']);
    expect(sel.runs.map((r) => r.run_id)).toEqual(['R1']);
  });

  it('agent_id filter', () => {
    const reviews = [
      rv(review('a', { findings: [finding(1)] })),
      rv(review('b', { agent_id: AGENT2_ID, agent_name: 'Perf', findings: [finding(2)] })),
    ];
    const sel = selectFindings(reviews, [], { agentId: AGENT2_ID, minSeverity: 'WARNING', limit: 15 });
    expect(sel.findings.map((x) => x.finding.id)).toEqual(['f2']);
  });
});

describe('get_findings tool', () => {
  it('no reviews yet -> not an error, with the hint and a schema-valid empty result', async () => {
    ctx = await connect(routes([], []));
    const r = await ctx.call('get_findings', { pr: PR });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain('No reviews yet for this PR. Start one with run_agent_on_pr.');
    expect(sc(r)).toMatchObject({ pr: PR, findings: [], total_matching: 0, omitted: 0, runs: [] });
  });

  it('bounded output: default limit 15, omitted count and narrowing hint, titles untrusted, echoes pr ref', async () => {
    const fs = Array.from({ length: 20 }, (_, i) => finding(i + 1, { category: 'security' }));
    ctx = await connect(routes([review('a', { findings: fs })], [run('run-a')]));
    const r = await ctx.call('get_findings', { pr: PR });
    const out = sc(r);
    expect(out.findings).toHaveLength(15);
    expect(out).toMatchObject({ total_matching: 20, omitted: 5, pr: PR });
    expect(out.findings[0].title).toBe('<untrusted source="finding_title">\nFinding 1\n</untrusted>');
    expect(out.findings[0]).not.toHaveProperty('rationale');
    expect(textOf(r)).toContain('Security: 15 WARNING (showing 15 of 20; 5 omitted - raise limit or filter by category).');
    expect(JSON.stringify(r)).not.toContain(PR_ID);
  });

  it('detailed adds truncated, delimited rationale and suggestion', async () => {
    ctx = await connect(routes([review('a', { findings: [finding(1)] })], []));
    const f = sc(await ctx.call('get_findings', { pr: PR, response_format: 'detailed' })).findings[0];
    expect(f.rationale.startsWith('<untrusted source="finding_rationale">')).toBe(true);
    expect(f.rationale.length).toBeLessThan(600);
    expect(f.suggestion).toContain('fix 1');
  });

  it('running run -> status listed and a call-again hint', async () => {
    ctx = await connect(routes([], [run('R1', { status: 'running' })]));
    const r = await ctx.call('get_findings', { pr: PR, run_ids: ['11111111-1111-4111-8111-aaaaaaaaaaaa'] });
    expect(textOf(r)).toContain('Unknown run_id');
    const r2 = await ctx.call('get_findings', { pr: PR });
    expect(sc(r2).runs).toEqual([{ run_id: 'R1', agent_name: 'Security', status: 'running' }]);
    expect(textOf(r2)).toContain('1 run still running - call again in ~10 s.');
  });

  it('run_ids returns that runs findings and status', async () => {
    const R = '88888888-8888-4888-8888-888888888888';
    ctx = await connect(
      routes([review('a', { run_id: R, findings: [finding(1, { severity: 'CRITICAL' })] })], [run(R, { status: 'done' })]),
    );
    const out = sc(await ctx.call('get_findings', { pr: PR, run_ids: [R], min_severity: 'CRITICAL' }));
    expect(out.runs).toEqual([{ run_id: R, agent_name: 'Security', status: 'done' }]);
    expect(out.findings.map((f: any) => f.id)).toEqual(['f1']);
  });

  it('failed run is surfaced without being an error', async () => {
    ctx = await connect(routes([], [run('R1', { status: 'failed', error: 'quota' })]));
    const r = await ctx.call('get_findings', { pr: PR });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toContain('1 run(s) failed.');
  });

  it('unknown PR -> actionable isError', async () => {
    ctx = await connect(routes([], []));
    const r = await ctx.call('get_findings', { pr: 'acme/payments-api#999' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('PR #999 not found in acme/payments-api');
  });
});
