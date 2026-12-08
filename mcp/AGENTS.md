# mcp — @devdigest/mcp (stdio MCP server, `devdigest-mcp`)

Thin MCP adapter over the local DevDigest Fastify API (`http://127.0.0.1:3001`). It is an HTTP client like the browser UI: no DB, no `server/src/modules/**` imports.

## Commands
`npm run typecheck` · `npm test` · `npm start` (stdio server; stdout is JSON-RPC only)

## Map
- `src/server.ts` — `createServer()`: `McpServer`, `instructions`, tool registration
- `src/index.ts` — entry: `serveStdio` (`legacy: 'serve'`)
- `src/tools/` — one file per tool (`list-agents`, `run-agent-on-pr`, `get-findings`, `get-conventions`)
- `src/resolve.ts` — `owner/repo#N` / `owner/repo` -> internal ids via `GET /repos`, `GET /repos/:id/pulls`
- `src/api-client.ts` · `src/config.ts` · `src/format.ts` · `src/schemas.ts` · `src/findings-select.ts`

## Conventions
- Tool input/output schemas are plain JSON Schema via `fromJsonSchema<T>()` (no `zod/v4` anywhere). Zod 3 is only for parsing API responses and reusing `@devdigest/shared`.
- Source of truth for tool definitions: [../specs/devdigest-mcp.md](../specs/devdigest-mcp.md) (a test asserts `tools/list` matches it).
- stdout carries only JSON-RPC; log to stderr; no `console.log` in `src/`.
- Untrusted text (PR title, finding text, convention rule/snippet, agent prompt) goes through `wrapUntrusted`.
- `confirm`/`dry_run` is an MCP-side gate, not enforced by the Fastify API.
- Base URL must be loopback; never send an `Origin` header.

## Gotchas
- Not a monorepo: own `package-lock.json` (npm). Aliases: `@devdigest/shared` -> `../server/src/vendor/shared`, `@devdigest/reviewer-core/*`, `zod` -> `mcp/node_modules/zod` (Zod 3).
- Zod 4 under `node_modules/@modelcontextprotocol/*` is a transitive SDK dependency; do not import it.

## Deeper
[README.md](README.md) · [INSIGHTS.md](INSIGHTS.md) · [docs/](docs/) · [specs/](specs/)
