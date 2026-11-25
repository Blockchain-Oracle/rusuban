// Bundles the day-1 probe into one dependency-free file that runs with the Sprite's Node.
import { build } from 'esbuild';

await build({
  entryPoints: ['probe/main.ts'],
  outfile: 'dist/probe.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  logLevel: 'info',
});
