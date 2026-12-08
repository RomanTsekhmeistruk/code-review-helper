import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer, SERVER_NAME } from './server.js';
import { ConfigError, loadConfig } from './config.js';
import { stderrLogger } from './logger.js';

/** stdio entry. stdout is reserved for JSON-RPC: everything else goes to stderr. */
function main(): void {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      stderrLogger.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  stderrLogger.info(`${SERVER_NAME} starting (API ${config.apiUrl})`);
  serveStdio(() => createServer({ config }), {
    legacy: 'serve',
    onerror: (e) => stderrLogger.error(e.message),
  });
}

main();
