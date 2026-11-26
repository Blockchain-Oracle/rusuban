// Bundles our code (and workspace packages) into dist/server.mjs; third-party packages stay
// external and are installed on the Sprite with `npm ci --omit=dev`, so native modules such as
// better-sqlite3 get their Linux builds (PLAN §3 Bundle row, §8).

import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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

// Runtime manifest for the Sprite: exact third-party versions only.
const runtime = {
  name: 'rusuban-agent-runtime',
  private: true,
  type: 'module',
  engines: { node: '>=24' },
  dependencies: Object.fromEntries(deps.filter(([n]) => external.includes(n))),
};
await writeFile(
  new URL('./dist/package.json', import.meta.url),
  `${JSON.stringify(runtime, null, 2)}\n`,
);
// Migrations ship beside the bundle; the agent runs them at boot (PLAN §2.2).
await rm(new URL('./dist/drizzle', import.meta.url), { recursive: true, force: true });
await cp(new URL('./drizzle', import.meta.url), new URL('./dist/drizzle', import.meta.url), {
  recursive: true,
});
console.log(
  `[build] dist/server.mjs + drizzle/ + runtime package.json (${external.length} external deps)`,
);
// A lockfile beside it, so the Sprite installs exactly these versions with `npm ci` (Codex S10).
execFileSync(
  'npm',
  ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
  {
    cwd: new URL('./dist/', import.meta.url),
    stdio: 'ignore',
  },
);
