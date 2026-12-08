import { z } from 'zod';
import { Agent, ReviewRunTarget } from '@devdigest/shared';
import type { McpServer } from '@modelcontextprotocol/server';
import { RUN_AGENT_ON_PR, type RunAgentOnPrOutput } from '../schemas.js';
import { ok, fail, untrusted, sanitizeInline } from '../format.js';
import { toToolError } from '../errors.js';
import { ApiNotFoundError, ApiRateLimitError } from '../api-client.js';
import type { ToolDeps } from './deps.js';

/** Only what the tool needs from the API's response (the `reviews` array is dropped). */
const StartResponse = z.object({ pr_id: z.string(), runs: z.array(ReviewRunTarget) });

const DRY_RUN_TEXT =
  'No review started. Each run is a paid LLM call. Re-call with confirm:true to start.';

export function registerRunAgentOnPr(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    RUN_AGENT_ON_PR.name,
    {
      description: RUN_AGENT_ON_PR.description,
      annotations: RUN_AGENT_ON_PR.annotations,
      inputSchema: RUN_AGENT_ON_PR.inputSchema,
      outputSchema: RUN_AGENT_ON_PR.outputSchema,
    },
    async (args) => {
      try {
        if (args.all && args.agent_id) {
          return fail('Pass either agent_id or all, not both.');
        }
        if (!args.all && !args.agent_id) {
          return fail('Provide agent_id or all:true (see list_agents).');
        }
        // MCP-side gate: a POST is sent only when confirm === true && dry_run !== true.
        const dryRun = args.confirm !== true || args.dry_run === true;
        const pr = await deps.resolver.resolvePr(args.pr);
        const prInfo = { ref: pr.ref, title: untrusted('pr_title', pr.title, 200) };

        if (dryRun) {
          const agents = await deps.api.get('/agents', z.array(Agent));
          const targets = args.all
            ? agents.filter((a) => a.enabled)
            : agents.filter((a) => a.id === args.agent_id);
          if (targets.length === 0) {
            return fail(
              args.all
                ? 'No enabled agents to run. Enable one in DevDigest or pass agent_id (see list_agents).'
                : `Agent ${sanitizeInline(args.agent_id ?? '')} not found. Call list_agents for valid agent ids.`,
            );
          }
          const out: RunAgentOnPrOutput = {
            dry_run: true,
            pr: prInfo,
            would_run: targets.map((a) => ({ agent_id: a.id, name: sanitizeInline(a.name), model: sanitizeInline(a.model) })),
          };
          return ok(DRY_RUN_TEXT, out as unknown as Record<string, unknown>);
        }

        const body = args.all ? { all: true } : { agentId: args.agent_id };
        let started: z.infer<typeof StartResponse>;
        try {
          started = await deps.api.post(`/pulls/${encodeURIComponent(pr.prId)}/review`, StartResponse, body);
        } catch (err) {
          if (err instanceof ApiRateLimitError) {
            return fail(
              `Rate limited (10 review starts/min). Retry in ${err.retryAfterSec ?? 60} s.`,
            );
          }
          if (err instanceof ApiNotFoundError) {
            return fail(`${err.message}. Check pr and agent_id (see list_agents).`);
          }
          throw err;
        }
        const out: RunAgentOnPrOutput = {
          dry_run: false,
          pr: prInfo,
          runs: started.runs.map((r) => ({ run_id: r.run_id, agent_id: r.agent_id, agent_name: sanitizeInline(r.agent_name) })),
        };
        return ok(
          `Started ${started.runs.length} run(s) on ${pr.ref}. They continue in the background: poll get_findings with these run_ids.`,
          out as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return toToolError(err, deps.log, RUN_AGENT_ON_PR.name);
      }
    },
  );
}
