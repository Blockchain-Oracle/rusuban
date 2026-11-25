import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { codePrKind, filesHash, PICKED_REPOS } from '../src/approvals/kinds-code.ts';
import { setSetting } from '../src/core/settings.ts';
import { codeFiles, codeTasks, shareLinks } from '../src/db/schema.ts';
import { safeRepoPath } from '../src/integrations/workshop.ts';
import { framed, renderApp } from '../src/modules/apps/render.ts';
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
  // Framed: the page lives only inside srcdoc, escaped; the wrapper has no script of its own.
  const wrap = framed(page, { note: '"><script>alert(2)</script>' });
  assert.equal(wrap.split('<script').length - 1, 0);
  assert.ok(wrap.includes('&lt;script&gt;window.evil=1'));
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
  const page = await ok.text();
  // The mini-app is framed inside a script-free wrapper whose policy allows no navigation.
  assert.match(
    page,
    /^<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'/,
  );
  assert.ok(page.includes('<iframe sandbox="allow-scripts"'));
  assert.ok(page.includes('window.__RUSUBAN_DATA__={&quot;money&quot;:[]}'));
  assert.ok(!page.includes('<script>window.evil'), 'nothing the page wrote runs in the wrapper');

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

test('review diff: computed from the base and the stored files; contradictions refused', async () => {
  const { GatewayError } = await import('@rusuban/sprites');
  const { reviewDiff } = await import('../src/modules/code/review-diff.ts');
  const base: Record<string, string> = { 'src/app.js': 'a\nb\nc\n', 'old.txt': 'bye\n' };
  const gw = {
    fetch: async (_p: string, path: string) => {
      const file = decodeURIComponent(path.split('/contents/')[1]?.split('?')[0] ?? '');
      if (!(file in base))
        throw new GatewayError({ kind: 'not_found', provider: 'github', path, status: 404 });
      return new Response(base[file]);
    },
  } as never;
  const sha = 'a'.repeat(40);
  const r = await reviewDiff(gw, 'me/app', sha, [
    { path: 'src/app.js', status: 'modified', content: Buffer.from('a\nB\nc\n') },
    { path: 'src/health.js', status: 'added', content: Buffer.from('ok\n') },
    { path: 'old.txt', status: 'deleted', content: null },
  ]);
  assert.deepEqual(r.stat, { files: 3, additions: 2, deletions: 2 });
  assert.match(
    r.diff,
    /diff --git a\/src\/app\.js b\/src\/app\.js\n--- a\/src\/app\.js\n\+\+\+ b\/src\/app\.js\n@@ -1,3 \+1,3 @@\n a\n-b\n\+B\n c/,
  );
  assert.match(r.diff, /new file mode 100644\n--- \/dev\/null\n\+\+\+ b\/src\/health\.js/);
  assert.match(r.diff, /deleted file mode 100644\n--- a\/old\.txt\n\+\+\+ \/dev\/null/);
  await assert.rejects(
    reviewDiff(gw, 'me/app', sha, [
      { path: 'src/app.js', status: 'added', content: Buffer.from('x') },
    ]),
    /already exists/,
  );
  await assert.rejects(
    reviewDiff(gw, 'me/app', sha, [
      { path: 'nope.js', status: 'modified', content: Buffer.from('x') },
    ]),
    /doesn't exist/,
  );
});

test('mini-app versions only go up, and undo restores the newest one left', async () => {
  const { db, config } = setup();
  const { appPublishKind } = await import('../src/approvals/kinds-code.ts');
  const { nextVersion } = await import('../src/modules/apps/apps.ts');
  const { miniApps } = await import('../src/db/schema.ts');
  const { eq } = await import('drizzle-orm');
  db.insert(miniApps)
    .values({
      id: 'app-v',
      title: 'T',
      want: 'w',
      scopes: ['money'],
      status: 'review',
      engine: 'codex',
      auth: 'api_key',
    })
    .run();
  const ctx = { db, config, gw: {} as never };
  const publish = async (html: string) => {
    const htmlHash = createHash('sha256').update(html).digest('hex');
    db.update(miniApps)
      .set({ draftHtml: html, draftHash: htmlHash })
      .where(eq(miniApps.id, 'app-v'))
      .run();
    const version = nextVersion(db, 'app-v');
    const done = await appPublishKind.execute(
      { appId: 'app-v', scopes: ['money'], htmlHash, version },
      ctx,
    );
    return { version, undo: done.undo as Record<string, unknown> };
  };
  const live = () => db.select().from(miniApps).where(eq(miniApps.id, 'app-v')).get();
  await publish('A');
  const b = await publish('B');
  assert.equal(b.version, 2);
  await appPublishKind.compensate?.(b.undo, ctx);
  assert.equal(live()?.publishedHtml, 'A', 'undo B: back to A');
  const c = await publish('C');
  assert.equal(c.version, 2, 'v2 was taken back, so C is the next v2');
  const d = await publish('D');
  assert.equal(d.version, 3);
  await appPublishKind.compensate?.(d.undo, ctx);
  assert.equal(live()?.publishedHtml, 'C', 'undo D restores C, not the undone B');
  // A card for a number someone else took is not run.
  await assert.rejects(
    appPublishKind.execute(
      { appId: 'app-v', scopes: ['money'], htmlHash: live()?.draftHash, version: 2 },
      ctx,
    ),
    /different v2/,
  );
});
