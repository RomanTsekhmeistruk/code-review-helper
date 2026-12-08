import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { agentRow, prRow, repoRow, REPO_ID, AGENT_ID } from './helpers/fake-api.js';

const launcher = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/devdigest-mcp.mjs');

/** Real loopback HTTP fake of the DevDigest API (records requests). */
async function startApi() {
  const seen: string[] = [];
  const routes: Record<string, unknown> = {
    'GET /agents': [agentRow()],
    'GET /repos': [repoRow()],
    [`GET /repos/${REPO_ID}/pulls`]: [prRow()],
  };
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const body = routes[`${req.method} ${req.url}`];
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? { error: { message: 'Not found' } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

describe('stdio smoke (real process, real launcher)', () => {
  it('stdout is JSON-RPC only; tools/list has the 4 tools; a dry run sends no POST', async () => {
    const api = await startApi();
    const child = spawn(process.execPath, [launcher], {
      env: { ...process.env, DEVDIGEST_API_URL: api.url },
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: path.dirname(launcher), // deliberately not the package root
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n');
    const waitFor = async (id: number) => {
      for (let i = 0; i < 200; i++) {
        const hit = stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`no response for id ${id}; stderr=${stderr}`);
    };

    try {
      send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } } });
      const init = await waitFor(1);
      expect(init.result.serverInfo.name).toBe('devdigest-mcp');
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });

      send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const list = await waitFor(2);
      const names = list.result.tools.map((t: { name: string }) => t.name).sort();
      expect(names).toEqual(['get_conventions', 'get_findings', 'list_agents', 'run_agent_on_pr']);
      expect(names).not.toContain('get_blast_radius');

      send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_agents', arguments: {} } });
      const agents = await waitFor(3);
      expect(agents.result.structuredContent.agents[0].id).toBe(AGENT_ID);

      send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'run_agent_on_pr', arguments: { pr: 'acme/payments-api#482', agent_id: AGENT_ID } } });
      const dry = await waitFor(4);
      expect(dry.result.structuredContent.dry_run).toBe(true);
      expect(api.seen.filter((s) => s.startsWith('POST'))).toEqual([]);

      // every stdout line must be a JSON-RPC message
      const lines = stdout.split('\n').filter(Boolean);
      expect(lines.length).toBeGreaterThanOrEqual(4);
      for (const l of lines) {
        const m = JSON.parse(l);
        expect(m.jsonrpc).toBe('2.0');
      }
      expect(stderr).toContain('devdigest-mcp starting');
    } finally {
      child.kill();
      await api.close();
    }
  }, 30000);

  it('refuses a non-loopback API URL (exit 1, message on stderr, nothing on stdout)', async () => {
    const child = spawn(process.execPath, [launcher], {
      env: { ...process.env, DEVDIGEST_API_URL: 'http://example.com' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const code = await new Promise<number | null>((r) => child.on('close', r));
    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('not loopback');
  }, 30000);
});
