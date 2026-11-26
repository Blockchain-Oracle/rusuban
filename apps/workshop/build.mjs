// Bundles the workshop service into dist/server.mjs; third-party packages stay external and are
// installed on the workshop Sprite with `npm install --omit=dev` (same shape as the agent, PLAN §8).

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const deps = Object.entries(pkg.dependencies ?? {});
const external = deps.filter(([, v]) => !String(v).startsWith('workspace:')).map(([n]) => n);

await mkdir(new URL('./dist/', import.meta.url), { recursive: true });
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  external,
  sourcemap: 'linked',
  logLevel: 'info',
});
const runtime = {
  name: 'rusuban-workshop-runtime',
  private: true,
  type: 'module',
  engines: { node: '>=24' },
  dependencies: Object.fromEntries(deps.filter(([n]) => external.includes(n))),
};
await writeFile(
  new URL('./dist/package.json', import.meta.url),
  `${JSON.stringify(runtime, null, 2)}\n`,
);
console.log(`[build] dist/server.mjs + runtime package.json (${external.length} external deps)`);
// A lockfile beside it, so the Sprite installs exactly these versions with `npm ci` (Codex S10).
execFileSync(
  'npm',
  ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
  {
    cwd: new URL('./dist/', import.meta.url),
    stdio: 'ignore',
  },
);
