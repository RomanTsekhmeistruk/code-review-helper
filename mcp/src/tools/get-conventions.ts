import { RepoConventions } from '@devdigest/shared';
import type { McpServer } from '@modelcontextprotocol/server';
import { GET_CONVENTIONS, type GetConventionsOutput } from '../schemas.js';
import { ok, untrusted, sanitizeInline } from '../format.js';
import { toToolError } from '../errors.js';
import type { ToolDeps } from './deps.js';

/** Sample paths requested from the API (not exposed to the model). */
const SAMPLES_REQUESTED = 10;

export function registerGetConventions(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    GET_CONVENTIONS.name,
    {
      description: GET_CONVENTIONS.description,
      annotations: GET_CONVENTIONS.annotations,
      inputSchema: GET_CONVENTIONS.inputSchema,
      outputSchema: GET_CONVENTIONS.outputSchema,
    },
    async (args) => {
      try {
        const limit = args.limit ?? 10;
        const includeSamples = args.include_samples ?? true;
        const repo = await deps.resolver.resolveRepo(args.repo);
        const data = await deps.api.get(`/repos/${encodeURIComponent(repo.id)}/conventions`, RepoConventions, {
          limit,
          samples: includeSamples ? SAMPLES_REQUESTED : 0,
        });

        const out: GetConventionsOutput = {
          repo: repo.fullName,
          extractor: data.extractor,
          total: data.total,
          conventions: data.conventions.map((c) => ({
            id: c.id,
            rule: untrusted('convention_rule', c.rule),
            ...(c.evidence_path ? { evidence_path: sanitizeInline(c.evidence_path) } : {}),
            ...(c.evidence_snippet ? { evidence_snippet: untrusted('convention_snippet', c.evidence_snippet) } : {}),
            confidence: c.confidence,
            accepted: c.accepted,
          })),
          ...(includeSamples
            ? { samples: { paths: data.samples.paths.map((p) => sanitizeInline(p)), index_status: data.samples.index_status } }
            : {}),
        };

        const parts: string[] = [];
        if (data.extractor === 'not_available') {
          parts.push('Rule extraction is not available yet (extractor=not_available).');
        } else {
          parts.push(`${data.conventions.length} of ${data.total} convention(s) shown.`);
        }
        if (includeSamples) {
          parts.push(
            data.samples.paths.length === 0
              ? 'repo not indexed - conventions samples unavailable.'
              : `${data.samples.paths.length} sample file path(s): read them to infer conventions.`,
          );
        }
        return ok(parts.join(' '), out as unknown as Record<string, unknown>);
      } catch (err) {
        return toToolError(err, deps.log, GET_CONVENTIONS.name);
      }
    },
  );
}
