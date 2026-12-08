import type { ApiClient } from '../api-client.js';
import type { Resolver } from '../resolve.js';
import type { Logger } from '../logger.js';

export interface ToolDeps {
  api: ApiClient;
  resolver: Resolver;
  log: Logger;
}
