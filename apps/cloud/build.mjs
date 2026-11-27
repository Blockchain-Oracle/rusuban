// Bundles the Rusuban Cloud hub into one file (its dependencies are plain JavaScript), so the
// Cloud Sprite needs no install step for it. The workspaces run the agent's own bundle.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/hub.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: 'linked',
  banner: {
    js: "import { createRequire as __hubRequire } from 'node:module'; const require = __hubRequire(import.meta.url);",
  },
  logLevel: 'info',
});
