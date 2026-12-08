import type { CallToolResult } from '@modelcontextprotocol/server';
import { wrapUntrusted, neutralizeUntrustedTags } from '@devdigest/reviewer-core/prompt';

/** Hard cap for the human-readable text of any tool result. */
export const MAX_TEXT_CHARS = 4000;

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

/** Default cap for short inline fields (names, paths, error text). */
export const INLINE_MAX = 200;

/**
 * Sanitize a SHORT untrusted string that is emitted as a plain field (name,
 * path, model, error text) and cannot be wrapped: strips control chars and
 * newlines, collapses whitespace, neutralizes `<untrusted` delimiter look-alikes
 * and truncates. Result is still a string.
 */
export function sanitizeInline(s: string, max = INLINE_MAX): string {
  // eslint-disable-next-line no-control-regex
  const flat = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return truncate(neutralizeUntrustedTags(flat), max);
}

/** Delimit untrusted text (PR/repo data) for the model; truncates first. */
export function untrusted(label: string, content: string, max = 500): string {
  return wrapUntrusted(label, truncate(content, max));
}

/** Success: short text + structured data (data lives only in structuredContent). */
export function ok(text: string, structured: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: truncate(text, MAX_TEXT_CHARS) }],
    structuredContent: structured,
  };
}

/** Non-error text-only result (e.g. "no reviews yet"), still with structured data when given. */
export function note(text: string, structured?: Record<string, unknown>): CallToolResult {
  return structured ? ok(text, structured) : { content: [{ type: 'text', text: truncate(text, MAX_TEXT_CHARS) }] };
}

/** Failure: `isError` with an actionable, stack-free message. */
export function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: truncate(message, 1000) }] };
}
