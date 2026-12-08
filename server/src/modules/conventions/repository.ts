import { and, count, eq } from 'drizzle-orm';
import type { ConventionCandidate } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ConventionsStore } from './ports.js';

/**
 * Data access for `conventions` (the ONLY owner of that table). Reads `repos`
 * itself to scope by workspace (no repo facade exists). Nullable columns map to
 * ''/0 so the contract stays total.
 */
export class ConventionsRepository implements ConventionsStore {
  constructor(private db: Db) {}

  async repoExists(workspaceId: string, repoId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: t.repos.id })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return !!row;
  }

  async listForRepo(
    repoId: string,
    limit: number,
  ): Promise<{ items: ConventionCandidate[]; total: number }> {
    const rows = await this.db
      .select()
      .from(t.conventions)
      .where(eq(t.conventions.repoId, repoId))
      .orderBy(t.conventions.id)
      .limit(limit);
    const [agg] = await this.db
      .select({ n: count() })
      .from(t.conventions)
      .where(eq(t.conventions.repoId, repoId));
    return {
      items: rows.map((r) => ({
        id: r.id,
        rule: r.rule,
        evidence_path: r.evidencePath ?? '',
        evidence_snippet: r.evidenceSnippet ?? '',
        confidence: r.confidence ?? 0,
        accepted: r.accepted,
      })),
      total: agg?.n ?? 0,
    };
  }
}
