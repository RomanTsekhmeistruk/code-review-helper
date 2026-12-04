import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { IntentSource } from '@devdigest/shared';

/**
 * Data access for `pr_intent` — the ONLY owner of that table. Maps the
 * `intent` column to the contract's `summary` and `numeric` cost to number.
 */

export interface StoredIntent {
  summary: string;
  inScope: string[];
  outOfScope: string[];
  riskAreas: string[];
  confidence: number | null;
  missingContext: string[];
  sources: IntentSource[];
  provider: string | null;
  model: string | null;
  headSha: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  derivedAt: Date;
}

export type StoredIntentInput = Omit<StoredIntent, 'derivedAt'>;

export class IntentRepository {
  constructor(private db: Db) {}

  async get(prId: string): Promise<StoredIntent | undefined> {
    const [row] = await this.db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
    if (!row) return undefined;
    return {
      summary: row.intent,
      inScope: row.inScope,
      outOfScope: row.outOfScope,
      riskAreas: row.riskAreas,
      confidence: row.confidence,
      missingContext: row.missingContext,
      sources: row.sources,
      provider: row.provider,
      model: row.model,
      headSha: row.headSha,
      tokensIn: row.tokensIn,
      tokensOut: row.tokensOut,
      // Drizzle returns `numeric` as a string.
      costUsd: row.costUsd == null ? null : Number(row.costUsd),
      derivedAt: row.derivedAt,
    };
  }

  async upsert(prId: string, data: StoredIntentInput): Promise<void> {
    const values = {
      intent: data.summary,
      inScope: data.inScope,
      outOfScope: data.outOfScope,
      riskAreas: data.riskAreas,
      confidence: data.confidence,
      missingContext: data.missingContext,
      sources: data.sources,
      provider: data.provider,
      model: data.model,
      headSha: data.headSha,
      tokensIn: data.tokensIn,
      tokensOut: data.tokensOut,
      costUsd: data.costUsd == null ? null : String(data.costUsd),
      derivedAt: new Date(),
    };
    await this.db
      .insert(t.prIntent)
      .values({ prId, ...values })
      .onConflictDoUpdate({ target: t.prIntent.prId, set: values });
  }
}
