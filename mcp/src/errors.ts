import type { CallToolResult } from '@modelcontextprotocol/server';
import { ApiError } from './api-client.js';
import { ResolutionError } from './resolve.js';
import { fail } from './format.js';
import type { Logger } from './logger.js';

/** Map any thrown value to an actionable `isError` result (never a stack trace). */
export function toToolError(err: unknown, log: Logger, tool: string): CallToolResult {
  if (err instanceof ResolutionError || err instanceof ApiError) return fail(err.message);
  log.error(`${tool} failed unexpectedly`, { error: err instanceof Error ? err.message : String(err) });
  return fail(`${tool} failed unexpectedly. Check the devdigest-mcp stderr log.`);
}
