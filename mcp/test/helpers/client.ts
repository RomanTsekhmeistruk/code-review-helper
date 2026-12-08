import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { createServer } from '../../src/server.js';
import { loadConfig } from '../../src/config.js';
import { silentLogger } from '../../src/logger.js';
import { createFakeApi, type FakeHandler } from './fake-api.js';

/** Connect an in-memory MCP client to a server backed by a fake API. */
export async function connect(routes: Record<string, FakeHandler>) {
  const api = createFakeApi(routes);
  const server = createServer({ config: loadConfig({}), fetch: api.fetch, log: silentLogger });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    client,
    api,
    close: async () => {
      await client.close();
      await server.close();
    },
    call: (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }),
  };
}

export const textOf = (r: { content?: unknown }): string =>
  ((r.content as { type: string; text?: string }[]) ?? []).map((c) => c.text ?? '').join('\n');
