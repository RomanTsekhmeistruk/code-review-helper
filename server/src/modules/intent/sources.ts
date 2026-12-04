import type { GitClient, GitHubClient, IntentSource, RepoRef } from '@devdigest/shared';
import {
  MAX_ISSUE_CHARS,
  MAX_SOURCES,
  MAX_SOURCE_TOTAL_CHARS,
  MAX_SPEC_CHARS,
  REASON_EXTERNAL,
  REASON_UNAVAILABLE,
} from './constants.js';
import { extractSourceRefs, type SourceRefs } from './helpers.js';

/**
 * Resolve linked issue + spec files into prompt texts and `sources` statuses.
 * Only same-repo GitHub issues (via the Octokit port) and files of the local
 * clone (via the Git port) are read. External links are NEVER fetched.
 */

export interface ResolvedSources {
  issue: { number: number; title: string; body: string | null } | null;
  specs: { path: string; content: string }[];
  sources: IntentSource[];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n…[truncated]` : s);

export async function resolveSources(
  deps: { github: () => Promise<GitHubClient>; git: GitClient },
  repo: RepoRef,
  refs: SourceRefs,
): Promise<ResolvedSources> {
  const sources: IntentSource[] = [];
  const specs: ResolvedSources['specs'] = [];
  let issue: ResolvedSources['issue'] = null;
  let budget = MAX_SOURCE_TOTAL_CHARS;
  let slots = MAX_SOURCES;

  const repoPaths = [...refs.repoPaths];
  const external = [...refs.external];

  refs.issues.forEach((n, i) => {
    if (i > 0) {
      sources.push({ kind: 'linked_issue', ref: `#${n}`, status: 'skipped', reason: 'only_first_issue_used' });
    }
  });
  const first = refs.issues[0];
  if (first !== undefined) {
    if (slots <= 0) {
      sources.push({ kind: 'linked_issue', ref: `#${first}`, status: 'skipped', reason: 'source_limit' });
    } else {
      slots--;
      try {
        const gh = await deps.github();
        const meta = await gh.getIssue(repo, first);
        const body = meta.body ? clip(meta.body, Math.min(MAX_ISSUE_CHARS, budget)) : null;
        budget -= (body?.length ?? 0) + meta.title.length;
        issue = { number: meta.number, title: meta.title, body };
        // Spec paths / external links written in the issue body are honoured too.
        if (meta.body) {
          const extra = extractSourceRefs(meta.body, repo);
          for (const p of extra.repoPaths) if (!repoPaths.includes(p)) repoPaths.push(p);
          for (const h of extra.external) if (!external.includes(h)) external.push(h);
        }
        sources.push({ kind: 'linked_issue', ref: `#${first}`, status: 'used', reason: null });
      } catch {
        sources.push({ kind: 'linked_issue', ref: `#${first}`, status: 'unavailable', reason: REASON_UNAVAILABLE });
      }
    }
  }

  for (const path of repoPaths) {
    if (slots <= 0) {
      sources.push({ kind: 'spec', ref: path, status: 'skipped', reason: 'source_limit' });
      continue;
    }
    if (budget <= 0) {
      sources.push({ kind: 'spec', ref: path, status: 'skipped', reason: 'prompt_budget_exhausted' });
      continue;
    }
    slots--;
    try {
      const content = await deps.git.readFile(repo, path);
      const text = clip(content, Math.min(MAX_SPEC_CHARS, budget));
      budget -= text.length;
      specs.push({ path, content: text });
      // readFile reads the clone's working copy, not the PR head.
      sources.push({ kind: 'spec', ref: path, status: 'used', reason: 'read_from_local_clone' });
    } catch {
      sources.push({ kind: 'spec', ref: path, status: 'unavailable', reason: REASON_UNAVAILABLE });
    }
  }

  for (const host of external) {
    sources.push({ kind: 'linked_issue', ref: host, status: 'unavailable', reason: REASON_EXTERNAL });
  }

  return { issue, specs, sources };
}
