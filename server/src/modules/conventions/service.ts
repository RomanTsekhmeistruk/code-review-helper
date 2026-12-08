import type { RepoConventions } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import type { RepoIntel } from '../repo-intel/types.js';
import type { ConventionsStore } from './ports.js';

export interface ConventionsQuery {
  limit: number;
  samples: number;
}

/**
 * Conventions read-model: stored rules + top-ranked sample files from the
 * repo-intel facade (which degrades to [] instead of throwing). Reached through
 * `container.conventions`.
 */
export class ConventionsService {
  constructor(
    private store: ConventionsStore,
    private repoIntel: RepoIntel,
  ) {}

  async get(workspaceId: string, repoId: string, q: ConventionsQuery): Promise<RepoConventions> {
    if (!(await this.store.repoExists(workspaceId, repoId))) {
      throw new NotFoundError('Repo not found');
    }
    const { items, total } = await this.store.listForRepo(repoId, q.limit);

    let paths: string[] = [];
    let indexStatus: RepoConventions['samples']['index_status'] = null;
    if (q.samples > 0) {
      try {
        paths = await this.repoIntel.getConventionSamples(repoId, q.samples);
      } catch {
        paths = [];
      }
      try {
        indexStatus = (await this.repoIntel.getIndexState(repoId)).status;
      } catch {
        indexStatus = null;
      }
    }

    return {
      repo_id: repoId,
      extractor: total > 0 ? 'available' : 'not_available',
      total,
      conventions: items,
      samples: { paths, index_status: indexStatus },
    };
  }
}
