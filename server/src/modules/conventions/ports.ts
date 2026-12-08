import type { ConventionCandidate } from '@devdigest/shared';

/** Persistence port for the `conventions` table (plain contract types, no Drizzle). */
export interface ConventionsStore {
  /** True when the repo exists in the workspace (workspace scoping lives here). */
  repoExists(workspaceId: string, repoId: string): Promise<boolean>;
  /** Stored conventions for a repo, at most `limit`, plus the total count. */
  listForRepo(
    repoId: string,
    limit: number,
  ): Promise<{ items: ConventionCandidate[]; total: number }>;
}
