import { McpServer } from '@modelcontextprotocol/server';
import { ApiClient } from './api-client.js';
import { loadConfig, type McpConfig } from './config.js';
import { Resolver } from './resolve.js';
import { stderrLogger, type Logger } from './logger.js';
import { SERVER_INSTRUCTIONS } from './schemas.js';
import type { ToolDeps } from './tools/deps.js';
import { registerListAgents } from './tools/list-agents.js';
import { registerGetConventions } from './tools/get-conventions.js';
import { registerRunAgentOnPr } from './tools/run-agent-on-pr.js';
import { registerGetFindings } from './tools/get-findings.js';

export const SERVER_NAME = 'devdigest-mcp';
export const SERVER_VERSION = '0.1.0';

export interface CreateServerOptions {
  config?: McpConfig;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  log?: Logger;
}

/** Builds the MCP server with exactly the registered tools. No `get_blast_radius` until M4. */
export function createServer(opts: CreateServerOptions = {}): McpServer {
  const config = opts.config ?? loadConfig();
  const log = opts.log ?? stderrLogger;
  const api = new ApiClient({
    baseUrl: config.apiUrl,
    timeoutMs: config.timeoutMs,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
  const deps: ToolDeps = { api, resolver: new Resolver(api), log };

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerListAgents(server, deps);
  registerRunAgentOnPr(server, deps);
  registerGetFindings(server, deps);
  registerGetConventions(server, deps);
  return server;
}
