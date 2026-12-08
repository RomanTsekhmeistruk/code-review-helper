/** In-memory fake of the DevDigest API: records requests, answers from a route table. */
export interface FakeCall {
  method: string;
  path: string;
  search: string;
  headers: Record<string, string>;
  body: unknown;
}
export type FakeReply = { status?: number; json?: unknown; headers?: Record<string, string> };
export type FakeHandler = FakeReply | ((call: FakeCall) => FakeReply);

export function createFakeApi(routes: Record<string, FakeHandler>) {
  const calls: FakeCall[] = [];
  const fakeFetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const call: FakeCall = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      search: url.search,
      headers,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const h = routes[`${call.method} ${call.path}`];
    if (!h) return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
    const r = typeof h === 'function' ? h(call) : h;
    return new Response(JSON.stringify(r.json ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
    });
  }) as typeof fetch;
  return { fetch: fakeFetch, calls, posts: () => calls.filter((c) => c.method === 'POST') };
}

export const REPO_ID = '11111111-1111-4111-8111-111111111111';
export const PR_ID = '22222222-2222-4222-8222-222222222222';
export const AGENT_ID = '33333333-3333-4333-8333-333333333333';
export const AGENT2_ID = '44444444-4444-4444-8444-444444444444';

export const repoRow = (over: Record<string, unknown> = {}) => ({
  id: REPO_ID,
  workspace_id: 'w',
  owner: 'acme',
  name: 'payments-api',
  full_name: 'acme/payments-api',
  default_branch: 'main',
  clone_path: null,
  last_polled_at: null,
  created_by: null,
  ...over,
});

export const prRow = (over: Record<string, unknown> = {}) => ({
  id: PR_ID,
  number: 482,
  title: 'Add retry to payments',
  author: 'bob',
  branch: 'feat',
  base: 'main',
  head_sha: 'abc',
  additions: 1,
  deletions: 0,
  files_count: 1,
  status: 'open',
  ...over,
});

export const agentRow = (over: Record<string, unknown> = {}) => ({
  id: AGENT_ID,
  name: 'Security',
  description: 'Finds vulns',
  provider: 'openai',
  model: 'gpt-x',
  system_prompt: 'You are a security reviewer. '.repeat(40),
  enabled: true,
  version: 1,
  strategy: 'single-pass',
  ci_fail_on: 'critical',
  repo_intel: true,
  ...over,
});

/** Routes common to most tool tests. */
export const baseRoutes = (): Record<string, FakeHandler> => ({
  'GET /repos': { json: [repoRow()] },
  [`GET /repos/${REPO_ID}/pulls`]: { json: [prRow()] },
});
