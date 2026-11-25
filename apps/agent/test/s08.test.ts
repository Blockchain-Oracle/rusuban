import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { codePrKind, filesHash, PICKED_REPOS } from '../src/approvals/kinds-code.ts';
import { setSetting } from '../src/core/settings.ts';
import { codeFiles, codeTasks, shareLinks } from '../src/db/schema.ts';
import { safeRepoPath } from '../src/integrations/workshop.ts';
import { renderApp } from '../src/modules/apps/render.ts';
import { splitTitle } from '../src/modules/code/code.ts';
import { setup } from './helpers.ts';

test('mini-app render: the policy comes first and data cannot close the script', () => {
  const page =
    '<!doctype html><html><head><script>window.evil=1</script></head><body>x</body></html>';
  const doc = renderApp(page, { note: '</script><script>alert(1)</script>', line: 'a\u2028b' });
  assert.ok(doc.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"'));
  assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('window.evil'));
  assert.ok(!doc.includes('</script><script>alert(1)'), 'a row never closes the data script');
  assert.ok(doc.includes('\\u003c/script\\u003e'));
  assert.ok(!doc.includes('\u2028'));
  assert.match(doc, /connect-src 'none'/);
  // No doctype: one is added, so the page never lands in quirks mode.
  assert.ok(renderApp('<div>hi</div>', {}).startsWith('<!doctype html><meta'));
});

test('workshop results: changed paths stay inside the repo', () => {
  for (const ok of ['src/index.ts', 'a/b/c.txt', '.github/workflows/ci.yml', 'README.md'])
    assert.equal(safeRepoPath(ok), true, ok);
  for (const bad of [
    '/etc/passwd',
    '../x',
    'a/../../x',
    '.git/config',
    'a//b',
    'a\\b',
    '',
    './a',
    'a/\0b',
  ])
    assert.equal(safeRepoPath(bad), false, JSON.stringify(bad));
});

test('code.pr: bound to every file; a changed file or an unpicked repo means not run', async () => {
  const { db, config } = setup();
  const content = Buffer.from('export const ok = true;\n');
  const sha256 = createHash('sha256').update(content).digest('hex');
  db.insert(codeTasks)
    .values({
      id: 'ct-1',
      repo: 'me/app',
      baseBranch: 'main',
      baseSha: 'a'.repeat(40),
      task: 'add ok',
      engine: 'codex',
      auth: 'api_key',
      status: 'ready',
    })
    .run();
  db.insert(codeFiles)
    .values({ taskId: 'ct-1', path: 'src/ok.ts', status: 'added', mode: '100644', sha256, content })
    .run();
  const rows = db.select().from(codeFiles).all();
  const payload = { taskId: 'ct-1', repo: 'me/app', filesHash: filesHash(rows) };
  const ctx = { db, config, gw: {} as never };

  assert.equal(await codePrKind.revalidate?.(payload, ctx), 'the repo is no longer one you picked');
  setSetting(db, PICKED_REPOS, ['Me/App']);
  assert.equal(await codePrKind.revalidate?.(payload, ctx), null, 'picked (case-insensitive)');

  // The same path with other content after the card: the hash no longer matches.
  const other = Buffer.from('export const ok = false;\n');
  db.update(codeFiles)
    .set({ content: other, sha256: createHash('sha256').update(other).digest('hex') })
    .run();
  assert.equal(
    await codePrKind.revalidate?.(payload, ctx),
    'the changes are not the ones on the card',
  );

  db.update(codeTasks).set({ status: 'pr_open' }).run();
  assert.equal(await codePrKind.revalidate?.(payload, ctx), 'the code task is pr open');
});

test('filesHash: order-independent, sensitive to path, mode and content', () => {
  const a = { path: 'a', status: 'added', mode: '100644', sha256: '1' };
  const b = { path: 'b', status: 'deleted', mode: '100644', sha256: null };
  assert.equal(filesHash([a, b]), filesHash([b, a]));
  assert.notEqual(filesHash([a]), filesHash([{ ...a, mode: '100755' }]));
  assert.notEqual(filesHash([a]), filesHash([{ ...a, sha256: '2' }]));
  assert.notEqual(filesHash([a]), filesHash([{ ...a, path: 'c' }]));
});

test('share links: only an active token for the published version opens', async () => {
  const { db, app } = setup();
  const { miniApps } = await import('../src/db/schema.ts');
  db.insert(miniApps)
    .values({
      id: 'app-1',
      title: 'T',
      want: 'w',
      scopes: ['money'],
      status: 'published',
      engine: 'codex',
      auth: 'api_key',
      publishedVersion: 2,
      publishedHtml: '<!doctype html><html><head></head><body>hi</body></html>',
    })
    .run();
  const token = 'x'.repeat(24);
  db.insert(shareLinks)
    .values({
      id: 'sh-1',
      appId: 'app-1',
      token,
      status: 'active',
      version: 2,
      snapshot: { money: [] },
      snapshotHash: 'h',
    })
    .run();
  const ok = await app.request(`/s/${token}`);
  assert.equal(ok.status, 200);
  assert.match(
    ok.headers.get('content-security-policy') ?? '',
    /^sandbox allow-scripts;.*connect-src 'none'/,
  );
  assert.ok((await ok.text()).includes('window.__RUSUBAN_DATA__={"money":[]}'));

  db.update(shareLinks).set({ status: 'revoked' }).run();
  assert.equal((await app.request(`/s/${token}`)).status, 404, 'revoked');
  db.update(shareLinks).set({ status: 'active', version: 1 }).run();
  assert.equal((await app.request(`/s/${token}`)).status, 404, 'an older version is never shown');
  assert.equal((await app.request('/s/short')).status, 404);
});

test('code tasks: the last "Title:" line from the coding agent becomes the PR title', () => {
  assert.deepEqual(splitTitle('Added /health.\n\nRan npm test.\nTitle: Add a /health route'), {
    title: 'Add a /health route',
    body: 'Added /health.\n\nRan npm test.',
  });
  assert.equal(splitTitle('Done.\n**Title:** `Add rate limits`').title, 'Add rate limits');
  assert.equal(splitTitle('No title line here').title, null);
  assert.equal(splitTitle(`Title: ${'x'.repeat(90)}`).title, null, 'too long: fall back');
  assert.equal(splitTitle(null).title, null);
});
