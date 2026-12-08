import { z } from 'zod';
import { Agent } from '@devdigest/shared';
import type { McpServer } from '@modelcontextprotocol/server';
import { LIST_AGENTS, type ListAgentsOutput } from '../schemas.js';
import { ok, untrusted, sanitizeInline } from '../format.js';
import { toToolError } from '../errors.js';
import type { ToolDeps } from './deps.js';

const PROMPT_MAX = 500;
/** Max agents in structuredContent; the rest is reported via `omitted`. */
const MAX_AGENTS = 50;

export function registerListAgents(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    LIST_AGENTS.name,
    {
      description: LIST_AGENTS.description,
      annotations: LIST_AGENTS.annotations,
      inputSchema: LIST_AGENTS.inputSchema,
      outputSchema: LIST_AGENTS.outputSchema,
    },
    async (args) => {
      try {
        const enabledOnly = args.enabled_only ?? true;
        const includePrompt = args.include_prompt ?? false;
        const all = await deps.api.get('/agents', z.array(Agent));
        const picked = enabledOnly ? all.filter((a) => a.enabled) : all;
        const out: ListAgentsOutput = {
          total: picked.length,
          omitted: Math.max(0, picked.length - MAX_AGENTS),
          agents: picked.slice(0, MAX_AGENTS).map((a) => ({
            id: a.id,
            name: sanitizeInline(a.name),
            ...(a.description ? { description: sanitizeInline(a.description) } : {}),
            provider: sanitizeInline(a.provider),
            model: sanitizeInline(a.model),
            enabled: a.enabled,
            ...(includePrompt ? { system_prompt: untrusted('agent_prompt', a.system_prompt, PROMPT_MAX) } : {}),
          })),
        };
        const text =
          picked.length === 0
            ? enabledOnly && all.length > 0
              ? `No enabled agents (${all.length} exist). Call again with enabled_only=false.`
              : 'No agents configured in DevDigest.'
            : `${picked.length} ${enabledOnly ? 'enabled ' : ''}agent(s). Use an agent id from the result as agent_id in run_agent_on_pr.${
                picked.length > MAX_AGENTS ? ` Showing ${MAX_AGENTS}; ${picked.length - MAX_AGENTS} omitted.` : ''
              }`;
        return ok(text, out as unknown as Record<string, unknown>);
      } catch (err) {
        return toToolError(err, deps.log, LIST_AGENTS.name);
      }
    },
  );
}
