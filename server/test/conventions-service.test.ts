import { describe, it, expect } from 'vitest';
import { ConventionsService } from '../src/modules/conventions/service.js';
import type { ConventionsStore } from '../src/modules/conventions/ports.js';
import type { RepoIntel, IndexState } from '../src/modules/repo-intel/types.js';
import { MockConventionsStore } from '../src/adapters/mocks.js';
import { NotFoundError } from '../src/platform/errors.js';
import { RepoConventions } from '@devdigest/shared';

const WS = 'w1';
const REPO = '11111111-1111-4111-8111-111111111111';

function intel(over: Partial<Pick<RepoIntel, 'getConventionSamples' | 'getIndexState'>> = {}): RepoIntel {
  return {
    getConventionSamples: async () => [],
    getIndexState: async () => ({ status: 'degraded' }) as IndexState,
    ...over,
  } as unknown as RepoIntel;
}

const rule = (i: number) => ({
  id: `c${i}`,
  rule: `rule ${i}`,
  evidence_path: 'src/a.ts',
  evidence_snippet: 'x',
  confidence: 0.5,
  accepted: false,
});

describe('ConventionsService (mock store, no Docker)', () => {
  const store: ConventionsStore = new MockConventionsStore(new Set([`${WS}:${REPO}`]));

  it('empty table -> extractor not_available, total 0, valid contract', async () => {
    const svc = new ConventionsService(store, intel({ getConventionSamples: async () => ['src/a.ts'] }));
    const out = await svc.get(WS, REPO, { limit: 10, samples: 10 });
    expect(out.extractor).toBe('not_available');
    expect(out.total).toBe(0);
    expect(out.conventions).toEqual([]);
    expect(out.samples.paths).toEqual(['src/a.ts']);
    expect(() => RepoConventions.parse(out)).not.toThrow();
  });

  it('stored rules -> available, limit applied, total is unbounded count', async () => {
    const s = new MockConventionsStore(new Set([`${WS}:${REPO}`]), { [REPO]: [rule(1), rule(2), rule(3)] });
    const out = await new ConventionsService(s, intel()).get(WS, REPO, { limit: 2, samples: 0 });
    expect(out.extractor).toBe('available');
    expect(out.total).toBe(3);
    expect(out.conventions).toHaveLength(2);
  });

  it('degraded facade (no samples, degraded state) does not throw', async () => {
    const out = await new ConventionsService(store, intel()).get(WS, REPO, { limit: 10, samples: 5 });
    expect(out.samples).toEqual({ paths: [], index_status: 'degraded' });
  });

  it('samples=0 skips the facade entirely', async () => {
    const boom = async () => {
      throw new Error('must not be called');
    };
    const out = await new ConventionsService(
      store,
      intel({ getConventionSamples: boom, getIndexState: boom }),
    ).get(WS, REPO, { limit: 10, samples: 0 });
    expect(out.samples).toEqual({ paths: [], index_status: null });
  });

  it('unknown repo or other workspace -> NotFoundError', async () => {
    const svc = new ConventionsService(store, intel());
    await expect(svc.get(WS, 'nope', { limit: 1, samples: 1 })).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.get('other', REPO, { limit: 1, samples: 1 })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('getIndexState throwing -> index_status null, paths kept', async () => {
    const svc = new ConventionsService(
      store,
      intel({
        getConventionSamples: async () => ['a.ts'],
        getIndexState: async () => {
          throw new Error('db down');
        },
      }),
    );
    const out = await svc.get(WS, REPO, { limit: 10, samples: 5 });
    expect(out.samples).toEqual({ paths: ['a.ts'], index_status: null });
  });
});
