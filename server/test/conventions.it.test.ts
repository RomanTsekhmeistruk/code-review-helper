/**
 * GET /repos/:id/conventions — stored rules + repo-intel sample paths.
 * Needs Postgres (Testcontainers).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import type { RepoConventions } from '@devdigest/shared';
import type { RepoIntel } from '../src/modules/repo-intel/types.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const fakeIntel = {
  getConventionSamples: async (_id: string, n: number) =>
    ['src/a.ts', 'src/b.ts', 'src/c.ts'].slice(0, n),
  getIndexState: async () => ({ status: 'full' }),
} as unknown as RepoIntel;

d('GET /repos/:id/conventions (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let repoId: string;
  let emptyRepoId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const db = pg.handle.db;
    const [ws] = await db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [r1] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'conv', fullName: 'acme/conv' })
      .returning();
    const [r2] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'conv-empty', fullName: 'acme/conv-empty' })
      .returning();
    repoId = r1!.id;
    emptyRepoId = r2!.id;
    await db.insert(t.conventions).values([
      { workspaceId, repoId, rule: 'Use named exports', evidencePath: 'src/a.ts', evidenceSnippet: 'export const a', confidence: 0.9 },
      { workspaceId, repoId, rule: 'No default exports' },
      { workspaceId, repoId, rule: 'Third rule' },
    ]);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  const app = () => buildApp({ config: config(), db: pg.handle.db, overrides: { repoIntel: fakeIntel } });

  it('returns rules (nulls mapped), limit, total and samples', async () => {
    const res = await (await app()).inject({ method: 'GET', url: `/repos/${repoId}/conventions?limit=2&samples=2` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as RepoConventions;
    expect(body.extractor).toBe('available');
    expect(body.total).toBe(3);
    expect(body.conventions).toHaveLength(2);
    for (const c of body.conventions) {
      expect(typeof c.evidence_path).toBe('string');
      expect(typeof c.confidence).toBe('number');
    }
    expect(body.samples).toEqual({ paths: ['src/a.ts', 'src/b.ts'], index_status: 'full' });
  });

  it('repo without rules -> not_available + samples only', async () => {
    const res = await (await app()).inject({ method: 'GET', url: `/repos/${emptyRepoId}/conventions` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as RepoConventions;
    expect(body.extractor).toBe('not_available');
    expect(body.total).toBe(0);
    expect(body.samples.paths.length).toBe(3);
  });

  it('unknown repo -> 404; bad id / out-of-range query -> 422', async () => {
    const a = await app();
    const unknown = await a.inject({ method: 'GET', url: '/repos/00000000-0000-4000-8000-000000000000/conventions' });
    expect(unknown.statusCode).toBe(404);
    expect((await a.inject({ method: 'GET', url: '/repos/not-a-uuid/conventions' })).statusCode).toBe(422);
    expect((await a.inject({ method: 'GET', url: `/repos/${repoId}/conventions?limit=51` })).statusCode).toBe(422);
    expect((await a.inject({ method: 'GET', url: `/repos/${repoId}/conventions?samples=31` })).statusCode).toBe(422);
  });
});
