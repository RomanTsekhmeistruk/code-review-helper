/**
 * Runtime config. The API base URL must be loopback: this server forwards
 * unauthenticated requests to the local DevDigest API, so it must never be
 * pointed at a remote host (SSRF / data exfiltration guard).
 */
export const DEFAULT_API_URL = 'http://127.0.0.1:3001';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export interface McpConfig {
  /** API base URL without trailing slash. */
  apiUrl: string;
  /** Per-request timeout in ms. */
  timeoutMs: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): McpConfig {
  const raw = env.DEVDIGEST_API_URL?.trim() || DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`DEVDIGEST_API_URL is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'http:') {
    throw new ConfigError('DEVDIGEST_API_URL must use http:// (loopback only).');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new ConfigError(
      `DEVDIGEST_API_URL host '${url.hostname}' is not loopback. Only 127.0.0.1, localhost or [::1] are allowed.`,
    );
  }
  if (url.username || url.password) {
    throw new ConfigError('DEVDIGEST_API_URL must not contain credentials.');
  }
  const timeout = Number(env.DEVDIGEST_API_TIMEOUT_MS ?? 15000);
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 120000) : 15000;
  return { apiUrl: `${url.protocol}//${url.host}`, timeoutMs };
}
