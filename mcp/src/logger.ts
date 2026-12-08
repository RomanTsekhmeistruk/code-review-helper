/** stderr-only logger: stdout is reserved for MCP JSON-RPC. */
export interface Logger {
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

function write(level: string, msg: string, meta?: Record<string, unknown>): void {
  const line = meta ? `${msg} ${JSON.stringify(meta)}` : msg;
  process.stderr.write(`[devdigest-mcp] ${level}: ${line}\n`);
}

export const stderrLogger: Logger = {
  info: (m, meta) => write('info', m, meta),
  warn: (m, meta) => write('warn', m, meta),
  error: (m, meta) => write('error', m, meta),
};

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
