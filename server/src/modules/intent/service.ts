import type {
  IntentSource,
  PrIntentRecord,
  Provider,
  UnifiedDiff,
  IntentClassification as IntentClassificationT,
} from '@devdigest/shared';
import { IntentClassification } from '@devdigest/shared';
import { buildIntentClassifierPrompt } from '@devdigest/reviewer-core';
import type { Container } from '../../platform/container.js';
import type { PinoLike, RunLogger } from '../../platform/run-logger.js';
import { NotFoundError } from '../../platform/errors.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { loadDiff } from '../reviews/diff-loader.js';
import { INTENT_SCHEMA_NAME, MAX_MANIFEST_CHARS, MAX_PR_BODY_CHARS } from './constants.js';
import {
  applyConfidencePolicy,
  buildMissingContext,
  extractSourceRefs,
  formatFileManifest,
} from './helpers.js';
import { resolveSources } from './sources.js';
import type { StoredIntent } from './repository.js';

type Pull = NonNullable<Awaited<ReturnType<Container['reviewRepo']['getPull']>>>;
type Repo = NonNullable<Awaited<ReturnType<Container['reviewRepo']['getRepo']>>>;

export interface IntentLogCtx {
  /** Structured stdout logger (pino). */
  logger?: PinoLike;
  /** Live Log sink when called from a review run. */
  runLog?: RunLogger;
}

/**
 * PR intent: a cheap classifier LLM call (model from `feature_models.review_intent`)
 * whose structured output is cached in `pr_intent` keyed by the PR head sha.
 * Exposed to other modules through `container.intent` (facade).
 */
export class IntentService {
  constructor(private container: Container) {}

  /** Stored intent for a PR (workspace-scoped); `stale` when the head moved. */
  async getForPull(workspaceId: string, prId: string): Promise<PrIntentRecord | null> {
    const pull = await this.container.reviewRepo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const row = await this.container.intentRepo.get(prId);
    return row ? this.toRecord(pull, row) : null;
  }

  /** Manual (re-)derive: always calls the classifier. */
  async derive(workspaceId: string, prId: string, ctx: IntentLogCtx = {}): Promise<PrIntentRecord> {
    const repo = this.container.reviewRepo;
    const pull = await repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const repoRow = await repo.getRepo(pull.repoId);
    if (!repoRow) throw new NotFoundError('Repo not found');
    const diff = await loadDiff(this.container, repo, workspaceId, pull, repoRow);
    return this.classify(workspaceId, pull, repoRow, diff, ctx);
  }

  /**
   * For the review executor: cached intent when the head sha matches, else a
   * fresh classification. Never throws — a failure degrades to `undefined`
   * (review proceeds without intent).
   */
  async ensureFresh(
    workspaceId: string,
    pull: Pull,
    repo: Repo,
    diff: UnifiedDiff,
    ctx: IntentLogCtx = {},
  ): Promise<{ record: PrIntentRecord; mode: 'fresh' | 'cached' } | undefined> {
    try {
      const row = await this.container.intentRepo.get(pull.id);
      if (row && row.headSha === pull.headSha) {
        return { record: this.toRecord(pull, row), mode: 'cached' };
      }
      return { record: await this.classify(workspaceId, pull, repo, diff, ctx), mode: 'fresh' };
    } catch (err) {
      const msg = `intent: classifier failed — ${(err as Error).message}; reviewing without intent`;
      ctx.runLog?.info(msg);
      ctx.logger?.warn({ call: 'intent_classifier', prId: pull.id, err: (err as Error).message }, msg);
      return undefined;
    }
  }

  private async classify(
    workspaceId: string,
    pull: Pull,
    repo: Repo,
    diff: UnifiedDiff,
    ctx: IntentLogCtx,
  ): Promise<PrIntentRecord> {
    const t0 = Date.now();
    const repoRef = { owner: repo.owner, name: repo.name };
    const choice = await resolveFeatureModel(this.container, workspaceId, 'review_intent');
    const llm = await this.container.llm(choice.provider as Provider);

    // ---- sources (same-repo issue + clone files only; external never fetched)
    const body = pull.body?.trim() ? pull.body.slice(0, MAX_PR_BODY_CHARS) : null;
    const refs = extractSourceRefs(body ?? '', repoRef);
    const resolved = await resolveSources(
      { github: () => this.container.github(), git: this.container.git },
      repoRef,
      refs,
    );

    const manifest = formatFileManifest(diff, MAX_MANIFEST_CHARS);
    const hunkHeaders = diff.files.reduce((n, f) => n + f.hunks.length, 0);
    const sources: IntentSource[] = [
      { kind: 'pr_title', ref: 'title', status: 'used', reason: null },
      body
        ? { kind: 'pr_description', ref: 'body', status: 'used', reason: null }
        : { kind: 'pr_description', ref: 'body', status: 'skipped', reason: 'empty_description' },
      ...resolved.sources,
      diff.files.length > 0
        ? { kind: 'file_list', ref: `${diff.files.length} file(s)`, status: 'used', reason: null }
        : { kind: 'file_list', ref: '0 files', status: 'skipped', reason: 'no_changed_files' },
      hunkHeaders > 0
        ? { kind: 'hunk_headers', ref: `${hunkHeaders} hunk(s)`, status: 'used', reason: null }
        : { kind: 'hunk_headers', ref: '0 hunks', status: 'skipped', reason: 'no_hunks' },
    ];
    const unavailable = sources.filter((s) => s.status === 'unavailable');

    const messages = buildIntentClassifierPrompt({
      title: pull.title,
      description: body,
      issue: resolved.issue,
      specs: resolved.specs,
      manifest,
      unavailable: unavailable.map((s) => ({ ref: `${s.kind} ${s.ref}`, reason: s.reason ?? 'unavailable' })),
    });

    // ---- CALL #1: the classifier (kept separate from the review call) -------
    const sessionId = `${repo.owner}/${repo.name}#${pull.number}:intent`;
    const res = await llm.completeStructured<IntentClassificationT>({
      model: choice.model,
      schema: IntentClassification,
      schemaName: INTENT_SCHEMA_NAME,
      messages,
      sessionId,
    });

    const confidence = applyConfidencePolicy(res.data.confidence, {
      emptyBody: body === null,
      unavailableCount: unavailable.length,
    });
    const stored = {
      summary: res.data.summary,
      inScope: res.data.in_scope,
      outOfScope: res.data.out_of_scope,
      riskAreas: res.data.risk_areas,
      confidence,
      missingContext: buildMissingContext(sources, res.data.missing_context),
      sources,
      provider: choice.provider,
      model: choice.model,
      headSha: pull.headSha,
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      costUsd: res.costUsd,
    };
    await this.container.intentRepo.upsert(pull.id, stored);

    // Lengths, paths, numbers and statuses only — never body/issue/spec/diff text.
    const estTokensIn = this.container.tokenizer.count(messages.map((m) => m.content).join('\n'));
    const durationMs = Date.now() - t0;
    ctx.logger?.info(
      {
        call: 'intent_classifier',
        prId: pull.id,
        provider: choice.provider,
        model: choice.model,
        sessionId,
        promptParts: {
          title_chars: pull.title.length,
          description_chars: body?.length ?? 0,
          description_empty: body === null,
          linked_issue: resolved.issue ? `#${resolved.issue.number}` : null,
          specs: resolved.specs.map((s) => s.path),
          files: diff.files.length,
          hunk_headers: hunkHeaders,
        },
        est_tokens_in: estTokensIn,
        tokens_in: res.tokensIn,
        tokens_out: res.tokensOut,
        cost_usd: res.costUsd,
        duration_ms: durationMs,
        sources: sources.map((s) => ({ kind: s.kind, ref: s.ref, status: s.status, reason: s.reason })),
        confidence,
        missing_context_count: stored.missingContext.length,
      },
      'intent: classified',
    );
    ctx.runLog?.info(
      `intent: classified with ${choice.provider}/${choice.model} — confidence ${confidence}, ` +
        `${sources.filter((s) => s.status === 'used').length} source(s) used, ` +
        `${unavailable.length} unavailable (${durationMs}ms)`,
    );

    const row = await this.container.intentRepo.get(pull.id);
    if (!row) throw new NotFoundError('Intent was not persisted');
    return this.toRecord(pull, row);
  }

  private toRecord(pull: Pull, row: StoredIntent): PrIntentRecord {
    return {
      pr_id: pull.id,
      summary: row.summary,
      in_scope: row.inScope,
      out_of_scope: row.outOfScope,
      risk_areas: row.riskAreas,
      confidence: row.confidence ?? 0,
      missing_context: row.missingContext,
      sources: row.sources,
      model: row.model,
      provider: row.provider,
      head_sha: row.headSha,
      stale: row.headSha !== pull.headSha,
      derived_at: row.derivedAt.toISOString(),
    };
  }
}
