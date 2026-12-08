#!/usr/bin/env node
// Launcher: runs src/index.ts through tsx with this package's tsconfig (path aliases
// to ../server/src/vendor/shared and ../reviewer-core/src), independent of the cwd.
// Keeps stdout clean: nothing here writes to it.
import { register } from 'tsx/esm/api';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
register({ tsconfig: `${root}tsconfig.json` });
await import(pathToFileURL(`${root}src/index.ts`).href);
