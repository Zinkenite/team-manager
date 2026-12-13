import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// tsc emits no application files. Both tasks must pass before Tauri can package.
const compiler = fork(fileURLToPath(import.meta.resolve('typescript/bin/tsc')), [
  '--incremental', '--tsBuildInfoFile', 'node_modules/.cache/hacktrack.tsbuildinfo',
]);
const [types, assets] = await Promise.allSettled([once(compiler, 'exit'), build()]);
if (types.status === 'rejected') throw types.reason;
if (assets.status === 'rejected') throw assets.reason;
if (types.value[0] !== 0) process.exitCode = 1;
