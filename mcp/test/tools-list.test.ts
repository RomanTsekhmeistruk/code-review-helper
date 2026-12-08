import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { connect } from './helpers/client.js';
import { baseRoutes } from './helpers/fake-api.js';

const specPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../specs/devdigest-mcp.md');
const spec = readFileSync(specPath, 'utf8');

interface SpecTool {
  name: string;
  description: string;
  annotations: Record<string, boolean>;
  input: unknown;
  output: unknown;
}

/** Parse "### N. tool" sections of the spec: Description, Annotations and the first two ```json blocks. */
function parseSpecTools(md: string): SpecTool[] {
  const sections = md.split(/^### \d+\. /m).slice(1);
  return sections.map((sec) => {
    const name = sec.split('\n')[0]!.trim();
    const description = JSON.parse(sec.match(/^Description: (".*")$/m)![1]!) as string;
    const annLine = sec.match(/^Annotations: (.*)$/m)![1]!;
    const annotations: Record<string, boolean> = {};
    for (const m of annLine.matchAll(/(\w+Hint) (true|false)/g)) annotations[m[1]!] = m[2] === 'true';
    const blocks = [...sec.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]!));
    return { name, description, annotations, input: blocks[0], output: blocks[1] };
  });
}

let ctx: Awaited<ReturnType<typeof connect>> | undefined;
afterEach(async () => {
  await ctx?.close();
  ctx = undefined;
});

describe('tools/list', () => {
  it('exposes exactly the 4 spec tools and no get_blast_radius', async () => {
    ctx = await connect(baseRoutes());
    const { tools } = await ctx.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['get_conventions', 'get_findings', 'list_agents', 'run_agent_on_pr'],
    );
    expect(tools.some((t) => t.name === 'get_blast_radius')).toBe(false);
  });

  it('definitions (description, annotations, input/output schema) match specs/devdigest-mcp.md', async () => {
    ctx = await connect(baseRoutes());
    const { tools } = await ctx.client.listTools();
    const specTools = parseSpecTools(spec);
    expect(specTools.map((s) => s.name).sort()).toEqual(tools.map((t) => t.name).sort());
    for (const s of specTools) {
      const t = tools.find((x) => x.name === s.name)!;
      expect(t.description, `${s.name} description`).toBe(s.description);
      expect(t.annotations, `${s.name} annotations`).toMatchObject(s.annotations);
      expect(t.inputSchema, `${s.name} input`).toMatchObject(s.input as object);
      expect(t.outputSchema, `${s.name} output`).toMatchObject(s.output as object);
    }
  });

  it('every tool states all four annotation hints explicitly', async () => {
    ctx = await connect(baseRoutes());
    const { tools } = await ctx.client.listTools();
    for (const t of tools) {
      for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
        expect(typeof (t.annotations as Record<string, unknown>)?.[k], `${t.name}.${k}`).toBe('boolean');
      }
    }
  });

  it('descriptions and server instructions stay under 4096 chars', async () => {
    ctx = await connect(baseRoutes());
    const { tools } = await ctx.client.listTools();
    for (const t of tools) expect((t.description ?? '').length).toBeLessThan(4096);
    expect((ctx.client.getInstructions() ?? '').length).toBeLessThan(4096);
  });

  it('server instructions match the spec text', async () => {
    ctx = await connect(baseRoutes());
    const m = spec.match(/## Server `instructions`\n"(.*)"/);
    expect(ctx.client.getInstructions()).toBe(m![1]);
  });
});
