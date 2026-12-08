import { describe, it, expect, afterEach } from 'vitest';
import { connect, textOf } from './helpers/client.js';
import { baseRoutes, agentRow, AGENT_ID, AGENT2_ID, PR_ID } from './helpers/fake-api.js';

let ctx: Awaited<ReturnType<typeof connect>> | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});
const sc = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;

const PR = 'acme/payments-api#482';
const started = {
  pr_id: PR_ID,
  runs: [{ run_id: '66666666-6666-4666-8666-666666666666', agent_id: AGENT_ID, agent_name: 'Security' }],
  reviews: [],
};
const routes = (post: any = { json: started }) => ({
  ...baseRoutes(),
  'GET /agents': { json: [agentRow(), agentRow({ id: AGENT2_ID, name: 'Perf', enabled: false })] },
  [`POST /pulls/${PR_ID}/review`]: post,
});

describe('run_agent_on_pr', () => {
  it('default call (no confirm) is a dry run: no POST, would_run listed, PR title untrusted', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: PR, agent_id: AGENT_ID });
    expect(r.isError).toBeFalsy();
    expect(ctx.api.posts()).toHaveLength(0);
    const out = sc(r);
    expect(out.dry_run).toBe(true);
    expect(out.would_run).toEqual([{ agent_id: AGENT_ID, name: 'Security', model: 'gpt-x' }]);
    expect(out.pr.ref).toBe(PR);
    expect(out.pr.title).toBe('<untrusted source="pr_title">\nAdd retry to payments\n</untrusted>');
    expect(out).not.toHaveProperty('runs');
    expect(textOf(r)).toBe(
      'No review started. Each run is a paid LLM call. Re-call with confirm:true to start.',
    );
  });

  it('confirm:false is a dry run', async () => {
    ctx = await connect(routes());
    await ctx.call('run_agent_on_pr', { pr: PR, agent_id: AGENT_ID, confirm: false });
    expect(ctx.api.posts()).toHaveLength(0);
  });

  it('confirm:true with dry_run:true is still a dry run (no POST)', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: PR, all: true, confirm: true, dry_run: true });
    expect(ctx.api.posts()).toHaveLength(0);
    expect(sc(r).dry_run).toBe(true);
    expect(sc(r).would_run.map((a: any) => a.name)).toEqual(['Security']); // enabled only
  });

  it('confirm:true sends exactly one POST with the resolved internal PR id and agentId', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: PR, agent_id: AGENT_ID, confirm: true });
    const posts = ctx.api.posts();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe(`/pulls/${PR_ID}/review`);
    expect(posts[0]!.body).toEqual({ agentId: AGENT_ID });
    const out = sc(r);
    expect(out.dry_run).toBe(false);
    expect(out.runs).toEqual([{ run_id: started.runs[0]!.run_id, agent_id: AGENT_ID, agent_name: 'Security' }]);
    expect(out).not.toHaveProperty('reviews');
    expect(out).not.toHaveProperty('would_run');
    expect(textOf(r)).toContain('poll get_findings');
  });

  it('confirm:true with all:true posts {all:true}', async () => {
    ctx = await connect(routes());
    await ctx.call('run_agent_on_pr', { pr: PR, all: true, confirm: true });
    expect(ctx.api.posts()[0]!.body).toEqual({ all: true });
  });

  it('missing agent_id and all -> isError, nothing requested at all', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: PR, confirm: true });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('Provide agent_id or all:true (see list_agents).');
    expect(ctx.api.calls).toHaveLength(0);
  });

  it('agent_id together with all:true -> isError, nothing requested', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: PR, agent_id: AGENT_ID, all: true, confirm: true });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('Pass either agent_id or all, not both.');
    expect(ctx.api.calls).toHaveLength(0);
  });

  it('429 -> actionable rate-limit text with Retry-After', async () => {
    ctx = await connect(routes({ status: 429, headers: { 'retry-after': '37' } }));
    const r = await ctx.call('run_agent_on_pr', { pr: PR, all: true, confirm: true });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('Rate limited (10 review starts/min). Retry in 37 s.');
  });

  it('404 from the API -> isError naming the problem', async () => {
    ctx = await connect(routes({ status: 404, json: { error: { message: 'Agent not found' } } }));
    const r = await ctx.call('run_agent_on_pr', { pr: PR, agent_id: AGENT_ID, confirm: true });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('Agent not found');
  });

  it('unknown repo / PR -> actionable isError and no POST', async () => {
    ctx = await connect(routes());
    const a = await ctx.call('run_agent_on_pr', { pr: 'acme/nope#1', all: true, confirm: true });
    expect(a.isError).toBe(true);
    expect(textOf(a)).toContain("Repo 'acme/nope' not found. Known repos: acme/payments-api");
    const b = await ctx.call('run_agent_on_pr', { pr: 'acme/payments-api#999', all: true, confirm: true });
    expect(textOf(b)).toContain('PR #999 not found in acme/payments-api');
    expect(ctx.api.posts()).toHaveLength(0);
  });

  it('dry run with an unknown agent_id -> isError', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: PR, agent_id: '77777777-7777-4777-8777-777777777777' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('list_agents');
  });

  it('a malformed pr never reaches the API', async () => {
    ctx = await connect(routes());
    const r = await ctx.call('run_agent_on_pr', { pr: 'not-a-pr', all: true, confirm: true }).catch((e) => e);
    expect(r instanceof Error || r.isError === true).toBe(true);
    expect(ctx.api.posts()).toHaveLength(0);
  });

});
