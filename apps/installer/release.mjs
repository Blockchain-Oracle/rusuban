// Builds the release visitors install from (PLAN S10): one tarball laid out like the repo
// (apps/agent/dist, apps/workshop/dist, scripts/dist) plus the installer, its SHA-256 in
// latest.json, and install.sh, all into apps/site/public so the site serves them as static files.
// Run with `pnpm release` from the repo root after `pnpm build:sprite`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const site = process.env.RUSUBAN_SITE;
if (!site || !/^https:\/\/[a-z0-9.-]+(\/[\w./-]*)?$/i.test(site)) {
  console.error(
    'Set RUSUBAN_SITE to the https address the site is served from, e.g. https://rusuban.example.com',
  );
  process.exit(1);
}

const app = process.env.RUSUBAN_APP;
if (!app || !/^https:\/\/[a-z0-9.-]+(\/[\w./-]*)?$/i.test(app)) {
  console.error(
    'Set RUSUBAN_APP to the https address of the hosted web app, e.g. https://app.rusuban.example.com',
  );
  process.exit(1);
}

const parts = [
  'apps/agent/dist/server.mjs',
  'apps/agent/dist/server.mjs.map',
  'apps/agent/dist/package.json',
  'apps/agent/dist/package-lock.json',
  'apps/agent/dist/drizzle',
  'apps/workshop/dist/server.mjs',
  'apps/workshop/dist/server.mjs.map',
  'apps/workshop/dist/package.json',
  'apps/workshop/dist/package-lock.json',
  'scripts/dist/probe.mjs',
  'apps/installer/dist/install.mjs',
];
for (const p of parts) {
  if (!existsSync(join(root, p))) {
    console.error(`${p} is missing: run \`pnpm build:sprite\` first.`);
    process.exit(1);
  }
}

// The installer must be built from the current source (a stale bundle once shipped old code).
const { statSync } = await import('node:fs');
const newestSrc = Math.max(
  ...readdirSync(join(root, 'apps/installer/src')).map(
    (f) => statSync(join(root, 'apps/installer/src', f)).mtimeMs,
  ),
);
if (statSync(join(root, 'apps/installer/dist/install.mjs')).mtimeMs < newestSrc) {
  console.error('apps/installer/dist/install.mjs is older than its source: run `pnpm release`.');
  process.exit(1);
}

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const version = `v${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
const stage = join(tmpdir(), `rusuban-release-${version}`);
rmSync(stage, { recursive: true, force: true });
for (const p of parts) {
  const to = p === 'apps/installer/dist/install.mjs' ? join(stage, 'install.mjs') : join(stage, p);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(join(root, p), to, { recursive: true });
}
writeFileSync(join(stage, 'VERSION'), `${version}\n`);
// The installer reads this: Composio's sign-in returns to the site, and the agent allows the app.
writeFileSync(
  join(stage, 'site.json'),
  `${JSON.stringify({ site: site.replace(/\/$/, ''), app: app.replace(/\/$/, '') }, null, 2)}\n`,
);

const out = join(root, 'apps/site/public/releases');
mkdirSync(out, { recursive: true });
// One release at a time: older tarballs are removed so the folder never grows.
for (const f of readdirSync(out)) if (f.startsWith('rusuban-v')) rmSync(join(out, f));
const file = `rusuban-${version}.tgz`;
execFileSync('tar', ['-czf', join(out, file), '-C', stage, '.'], { stdio: 'inherit' });
const sha256 = createHash('sha256')
  .update(readFileSync(join(out, file)))
  .digest('hex');
writeFileSync(
  join(out, 'latest.json'),
  `${JSON.stringify({ version, file, sha256, built: now.toISOString() }, null, 2)}\n`,
);
const script = readFileSync(join(root, 'apps/installer/install.sh'), 'utf8').replaceAll(
  '__RUSUBAN_SITE__',
  site.replace(/\/$/, ''),
);
writeFileSync(join(root, 'apps/site/public/install.sh'), script, { mode: 0o755 });
rmSync(stage, { recursive: true, force: true });
console.log(`[release] ${file} (${sha256.slice(0, 12)}…) and install.sh in apps/site/public`);
