import { z } from 'zod';
import { PrMeta, Repo } from '@devdigest/shared';
import type { ApiClient } from './api-client.js';
import { sanitizeInline } from './format.js';

export const PR_REF_RE = /^[^/\s]+\/[^#\s]+#[0-9]+$/;
export const REPO_REF_RE = /^[^/\s]+\/[^/\s]+$/;

/** User-facing resolution failure (unknown repo / PR / bad ref). Mapped to `isError`. */
export class ResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResolutionError';
  }
}

export interface ResolvedRepo {
  id: string;
  fullName: string;
}
export interface ResolvedPr {
  repo: ResolvedRepo;
  /** Internal PR id (uuid) - never shown to the model. */
  prId: string;
  number: number;
  title: string;
  /** Canonical `owner/repo#number`. */
  ref: string;
}

const MAX_KNOWN_REPOS = 10;

interface CacheEntry<T> {
  at: number;
  value: T;
}

export interface ResolverOptions {
  /** Cache lifetime (ms). Default 60 s: saves requests under the API's 120/min limit. */
  ttlMs?: number;
  now?: () => number;
}

/**
 * Resolves human references to internal ids through the public API:
 *   `owner/repo`        -> GET /repos         (match `full_name`, case-insensitive)
 *   `owner/repo#number` -> GET /repos/:id/pulls (match `number`)
 * `GET /repos` and `GET /repos/:id/pulls` return ALL rows (no pagination), so a
 * match miss means the repo/PR is genuinely unknown to DevDigest. A miss on a
 * cached list triggers exactly one forced refetch (the PR may be freshly imported).
 */
export class Resolver {
  private repos?: CacheEntry<Repo[]>;
  private pulls = new Map<string, CacheEntry<PrMeta[]>>();
  private readonly ttl: number;
  private readonly now: () => number;

  constructor(
    private readonly api: ApiClient,
    opts: ResolverOptions = {},
  ) {
    this.ttl = opts.ttlMs ?? 60_000;
    this.now = opts.now ?? Date.now;
  }

  private fresh(e: CacheEntry<unknown> | undefined): boolean {
    return !!e && this.now() - e.at < this.ttl;
  }

  private async listRepos(force: boolean): Promise<Repo[]> {
    if (!force && this.repos && this.fresh(this.repos)) return this.repos.value;
    const value = await this.api.get('/repos', z.array(Repo));
    this.repos = { at: this.now(), value };
    return value;
  }

  private async listPulls(repoId: string, force: boolean): Promise<PrMeta[]> {
    const cached = this.pulls.get(repoId);
    if (!force && cached && this.fresh(cached)) return cached.value;
    const value = await this.api.get(`/repos/${encodeURIComponent(repoId)}/pulls`, z.array(PrMeta));
    this.pulls.set(repoId, { at: this.now(), value });
    return value;
  }

  async resolveRepo(ref: string): Promise<ResolvedRepo> {
    if (!REPO_REF_RE.test(ref)) {
      throw new ResolutionError(`Invalid repo '${ref}'. Use owner/repo, e.g. acme/payments-api.`);
    }
    const want = ref.toLowerCase();
    const find = (list: Repo[]) => list.find((r) => r.full_name.toLowerCase() === want);

    let list = await this.listRepos(false);
    let hit = find(list);
    if (!hit) {
      list = await this.listRepos(true);
      hit = find(list);
    }
    if (!hit) {
      const known = list.slice(0, MAX_KNOWN_REPOS).map((r) => sanitizeInline(r.full_name, 100));
      throw new ResolutionError(
        `Repo '${ref}' not found. Known repos: ${known.length ? known.join(', ') : '(none imported yet)'}${
          list.length > MAX_KNOWN_REPOS ? ` (first ${MAX_KNOWN_REPOS})` : ''
        }.`,
      );
    }
    return { id: hit.id, fullName: hit.full_name };
  }

  async resolvePr(ref: string): Promise<ResolvedPr> {
    if (!PR_REF_RE.test(ref)) {
      throw new ResolutionError(`Invalid pr '${ref}'. Use owner/repo#number, e.g. acme/payments-api#482.`);
    }
    const hashAt = ref.lastIndexOf('#');
    const repoRef = ref.slice(0, hashAt);
    const number = Number(ref.slice(hashAt + 1));
    const repo = await this.resolveRepo(repoRef);

    const find = (list: PrMeta[]) => list.find((p) => p.number === number);
    let hit = find(await this.listPulls(repo.id, false));
    if (!hit) hit = find(await this.listPulls(repo.id, true));
    if (!hit || !hit.id) {
      throw new ResolutionError(
        `PR #${number} not found in ${repo.fullName} (it may not be imported yet; refresh the repo in DevDigest).`,
      );
    }
    return {
      repo,
      prId: hit.id,
      number,
      title: hit.title,
      ref: `${repo.fullName}#${number}`,
    };
  }
}
