import type { ZodType } from 'zod';
import { sanitizeInline } from './format.js';

/** Typed failures of the DevDigest API client; tools map them to `isError` text. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
export class ApiDownError extends ApiError {
  constructor(readonly baseUrl: string) {
    super(`DevDigest API not reachable at ${baseUrl}. Start it with ./scripts/dev.sh and retry.`);
    this.name = 'ApiDownError';
  }
}
export class ApiNotFoundError extends ApiError {
  constructor(message = 'Not found') {
    super(message, 404);
    this.name = 'ApiNotFoundError';
  }
}
export class ApiRateLimitError extends ApiError {
  constructor(readonly retryAfterSec: number | null) {
    super(
      retryAfterSec != null
        ? `Rate limited by the DevDigest API. Retry in ${retryAfterSec} s.`
        : 'Rate limited by the DevDigest API. Retry shortly.',
      429,
    );
    this.name = 'ApiRateLimitError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  /** Max response body size in bytes. Default 5 MB. */
  maxBodyBytes?: number;
}

export const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;

/** Read the body as text, aborting once it exceeds `max` bytes. Returns null when too large. */
async function readCapped(res: Response, max: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Extract a short, safe message from the API's `{ error: { message } }` body. */
function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'error' in body) {
    const e = (body as { error?: { message?: unknown } }).error;
    if (e && typeof e.message === 'string') return sanitizeInline(e.message, 300);
  }
  return fallback;
}

/**
 * Minimal JSON HTTP client. Never sends an `Origin` header (the API's CORS
 * allowlist is for the browser UI), never follows redirects, and parses every
 * success body with a Zod 3 schema from `@devdigest/shared`.
 */
export class ApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxBodyBytes: number;
  constructor(private readonly opts: ApiClientOptions) {
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15000;
    this.maxBodyBytes = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  }

  get baseUrl(): string {
    return this.opts.baseUrl;
  }

  get<T>(path: string, schema: ZodType<T>, query?: Record<string, string | number | undefined>): Promise<T> {
    return this.request('GET', path, schema, undefined, query);
  }

  post<T>(path: string, schema: ZodType<T>, body?: unknown): Promise<T> {
    return this.request('POST', path, schema, body ?? {});
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    schema: ZodType<T>,
    body?: unknown,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    const url = new URL(path, this.opts.baseUrl);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new ApiError(`DevDigest API did not answer within ${this.timeoutMs} ms (${method} ${path}).`);
      }
      throw new ApiDownError(this.opts.baseUrl);
    }

    let json: unknown = undefined;
    const text = await readCapped(res, this.maxBodyBytes).catch(() => '');
    if (text === null) {
      throw new ApiError(
        `DevDigest API response for ${method} ${path} exceeds ${Math.round(this.maxBodyBytes / 1024 / 1024)} MB. Narrow the request (smaller limit, filters) or use the DevDigest UI.`,
        res.status,
      );
    }
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }

    if (res.status === 404) throw new ApiNotFoundError(errorMessage(json, 'Not found'));
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after'));
      throw new ApiRateLimitError(Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : null);
    }
    if (!res.ok) {
      throw new ApiError(
        `DevDigest API error ${res.status} on ${method} ${sanitizeInline(path)}: ${errorMessage(json, res.statusText || 'request failed')}`,
        res.status,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(`Unexpected response shape from ${method} ${path} (API/MCP contract drift?).`, res.status);
    }
    return parsed.data;
  }
}
