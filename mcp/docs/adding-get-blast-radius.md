# Adding `get_blast_radius` (M4)

Not registered today (no stub). When Blast Radius ships:

1. **Server**: add a route over `container.repoIntel.getBlastRadius(repoId, changedFiles)` (module + service per onion rules) and a `BlastResult` contract in `server/src/vendor/shared`; mirror it into `client/src/vendor/shared` only if the UI uses it.
2. **MCP**: add `src/tools/get-blast-radius.ts` with a JSON Schema in `src/schemas.ts` (`fromJsonSchema`, `readOnlyHint: true`), take `pr` as `owner/repo#number` (resolved by `src/resolve.ts`), wrap file/symbol text with `untrusted`, and call `registerGetBlastRadius(server, deps)` in `createServer()`.
3. **Notifications**: static registration needs none. Only if the tool is registered dynamically after connect, advertise `tools.listChanged: true` and call `sendToolListChanged()`.
4. **Spec + tests**: add the tool to `specs/devdigest-mcp.md` (the `tools/list` test parses it), and update the expected tool set in `test/tools-list.test.ts` and `test/stdio-smoke.test.ts`.
