// Bundles the installer into one file that runs with the Node on your Mac.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/install.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Bundled CommonJS packages (qrcode) call require(); give the ESM bundle one.
  banner: {
    js: "import { createRequire as __rusubanRequire } from 'node:module'; const require = __rusubanRequire(import.meta.url);",
  },
  logLevel: 'info',
});
