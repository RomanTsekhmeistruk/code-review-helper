# @devdigest/mcp

Local **stdio MCP server** for DevDigest (`devdigest-mcp`). A thin client over the Fastify API (`http://127.0.0.1:3001`): it lets an MCP client such as Claude Code list review agents, start PR reviews, read findings and read repo conventions with minimal context cost.

Spec and exact tool definitions: [../specs/devdigest-mcp.md](../specs/devdigest-mcp.md). Plan: [../specs/devdigest-mcp.plan.md](../specs/devdigest-mcp.plan.md).

## Tools

| Tool | Backed by | Notes |
|------|-----------|-------|
| `list_agents` | `GET /agents` | prompts omitted unless `include_prompt` |
| `run_agent_on_pr` | `POST /pulls/:id/review` | **dry run by default**; a POST is sent only with `confirm:true` and no `dry_run:true` |
| `get_findings` | `GET /pulls/:id/reviews` + `/runs` | newest review per agent, `min_severity=WARNING`, `limit=15`, `omitted` + run status |
| `get_conventions` | `GET /repos/:id/conventions` | `extractor='not_available'` until M2; sample file paths only |

PRs and repos are referenced as `owner/repo#number` and `owner/repo`; `src/resolve.ts` maps them to internal ids via `GET /repos` and `GET /repos/:id/pulls` (cached 60 s). No tool exposes internal uuids for PRs/repos.

```mermaid
flowchart LR
  CC[Claude Code] -- stdio JSON-RPC --> M[devdigest-mcp]
  M -- HTTP --> R[Fastify API :3001]
```

## Run

1. Start the stack: `./scripts/dev.sh` (the API must be up on `127.0.0.1:3001`).
2. Claude Code picks up the project-scoped [`.mcp.json`](../.mcp.json) (`node mcp/bin/devdigest-mcp.mjs`); approve it, then check `/mcp`.
3. Manual: `cd mcp && npm install && npm start` (stdout is JSON-RPC only; logs go to stderr).

| Env | Default | Notes |
|-----|---------|-------|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | **must be loopback** (`127.0.0.1`, `localhost`, `[::1]`), otherwise the server exits |
| `DEVDIGEST_API_TIMEOUT_MS` | `15000` | per request, max 120000 |

No secrets are needed or stored here; provider keys stay in the DevDigest server.

## Security notes
- `confirm` / `dry_run` is an **MCP-side** gate. The Fastify API does not enforce it: a direct `POST /pulls/:id/review` bypasses it, and a model can pass `confirm:true` itself. Keep Claude Code's tool permission prompt on `run_agent_on_pr`.
- `confirm` is a model-supplied flag, **not human approval**. The real safeguard is the client's per-call permission prompt: do not auto-approve `mcp__devdigest__run_agent_on_pr`. A direct API call bypasses the gate, and `all:true` multiplies paid runs (bounded only by the API's 10 starts/min).
- Short untrusted fields (agent/file names, paths, API error text) go through `sanitizeInline` (control chars stripped, truncated, `<untrusted` look-alikes neutralized); API response bodies over 5 MB are refused.
- PR titles, finding text, convention rules/snippets and agent prompts are wrapped in `<untrusted>` (`wrapUntrusted` from reviewer-core) and truncated. The server `instructions` tell the model they are data.
- No `Origin` header is sent; redirects are refused.
- Rate limits of the API apply: 10 review starts/min, 120 requests/min.

## Commands
`npm run typecheck` · `npm test` (unit, in-memory MCP client against a fake API, stdio smoke) · `npm start`

## Adding `get_blast_radius` (M4)
See [docs/adding-get-blast-radius.md](docs/adding-get-blast-radius.md). It is intentionally not registered and has no stub.
