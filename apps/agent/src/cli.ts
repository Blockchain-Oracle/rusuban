import { createPairingCode, listDevices, revokeDevice } from './auth/pairing.ts';
import { brainCheck } from './brain/check.ts';
import type { Config } from './config.ts';
import { recordActivity } from './core/activity.ts';
import { gateway } from './core/gateway.ts';
import { flushLedger } from './core/ledger.ts';
import { scheduleTimer } from './core/timers.ts';
import type { Db } from './db/client.ts';
import { createSession, releaseSession } from './integrations/browserbase.ts';
import { agentName, callerAgent, outboundNumber } from './integrations/elevenlabs.ts';
import { LiveBrowser } from './modules/errands/browser.ts';
import { domainAllowed } from './modules/errands/errands.ts';

/**
 * Owner commands, run on the Sprite with `sprite exec` (only someone signed in to the owner's
 * Fly account can run them):
 *   node --env-file=agent.env server.mjs pair [--viewer] [--label <name>]
 *   node --env-file=agent.env server.mjs devices
 *   node --env-file=agent.env server.mjs revoke <device-id>
 *   node --env-file=agent.env server.mjs flush-ledger   (mirror new activity to Box now)
 *   node --env-file=agent.env server.mjs brain-check    (one streamed agent turn with a tool)
 *   node --env-file=agent.env server.mjs run-now <timer> (e.g. poll.box: due now, runs on the next drain)
 *   node --env-file=agent.env server.mjs workshop-check (signed status of the workshop Sprite)
 *   node --env-file=agent.env server.mjs push-note      (the latest needs-you note to your phones again)
 *   node --env-file=agent.env server.mjs measure-writers [--count 20] [--models a,b] (Ollama vs the fast model on real notes)
 */
export async function runCli(db: Db, config: Config, args: string[]): Promise<number> {
  const [command, ...rest] = args;
  const flag = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };

  if (command === 'pair') {
    const role = rest.includes('--viewer') ? 'viewer' : 'owner';
    const { code, expiresAt } = createPairingCode(db, { role, label: flag('--label') });
    const minutes = Math.round((expiresAt - Date.now()) / 60_000);
    console.log(`Pairing code (${role}): ${code}  — works once, for ${minutes} minutes`);
    return 0;
  }
  if (command === 'devices') {
    for (const d of listDevices(db)) {
      const state = d.revokedAt ? 'revoked' : 'active';
      console.log(
        `${d.id}  ${d.role.padEnd(6)} ${d.platform.padEnd(7)} ${state.padEnd(7)} ${d.name}`,
      );
    }
    return 0;
  }
  if (command === 'revoke') {
    const id = rest[0];
    if (!id || !revokeDevice(db, id)) {
      console.error('no active device with that id');
      return 1;
    }
    recordActivity(db, {
      kind: 'device_revoked',
      title: 'Removed a device',
      startedBy: 'you',
      outcome: 'done',
      detail: { deviceId: id, by: 'cli' },
    });
    console.log(`revoked ${id}`);
    return 0;
  }
  // Sends the latest open needs-you note to the owner's phones again, with Reply and Done, so the
  // notification actions can be tried without waiting for new mail. Ignores quiet hours.
  if (command === 'push-note') {
    const { AGENT_THREAD } = await import('@rusuban/shared');
    const { and, desc, eq } = await import('drizzle-orm');
    const { messages } = await import('./db/schema.ts');
    const { getItem } = await import('./modules/items/store.ts');
    const { sendPush } = await import('./core/push.ts');
    if (!config.PUBLIC_URL) {
      console.error('PUBLIC_URL is not set');
      return 1;
    }
    const rows = db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, AGENT_THREAD.id), eq(messages.role, 'assistant')))
      .orderBy(desc(messages.createdAt))
      .limit(200)
      .all();
    for (const m of rows) {
      const parts = m.parts as {
        type: string;
        text?: string;
        data?: { kind?: string; itemId?: string; tone?: string };
      }[];
      const note = parts.find((p) => p.type === 'data-note')?.data;
      if (note?.kind !== 'item' || note.tone !== 'needs' || !note.itemId) continue;
      const item = getItem(db, note.itemId);
      if (!item || item.status !== 'open') continue;
      const body = parts.find((p) => p.type === 'text')?.text ?? item.title;
      const r = await sendPush(
        db,
        { title: item.sender ?? item.title, body, url: '/', note: { itemId: item.id } },
        { publicUrl: config.PUBLIC_URL, scheduled: true },
      );
      console.log(`sent to ${r.sent} device(s), ${r.failed} failed: "${item.title.slice(0, 60)}"`);
      return r.sent ? 0 : 1;
    }
    console.error('no open needs-you note to send');
    return 1;
  }
  // The owner's Gmail address (from Gmail itself), so Cloud's sign-in can find this agent.
  if (command === 'owner-email') {
    const { ownerAddress } = await import('./approvals/targets.ts');
    const gw = await gateway(db, (m) => console.error(m));
    const email = gw ? await ownerAddress({ gw, config, db } as never) : null;
    if (!email) {
      console.error('Gmail is not connected, so the owner address is unknown');
      return 1;
    }
    console.log(email);
    return 0;
  }
  // Ollama vs the brain provider's fast model, writing the same notes on real items.
  if (command === 'triage-check') {
    // Sorts every open needs-you item again with today's rules and prints before → after.
    // Writes nothing to items; run it on a copy (DATA_DIR=/tmp/copy) to be sure.
    const { classify } = await import('./modules/items/triage.ts');
    const { openItems } = await import('./modules/items/store.ts');
    const gw = await gateway(db, console.log);
    if (!gw?.has('typesafe')) {
      console.error('no Jev connector');
      return 1;
    }
    const match = flag('--match')?.toLowerCase();
    const later = rest.includes('--later');
    const open = openItems(db, later ? 'can_wait' : 'needs_you', 300).filter(
      (i) =>
        i.source !== 'watcher' &&
        (!match || `${i.sender} ${i.title}`.toLowerCase().includes(match)),
    );
    let stay = 0;
    for (const item of open) {
      const c = await classify(db, gw, config, item);
      const kind = c.rule ? `rule: ${c.rule}` : `${c.kind ?? '?'}`;
      const p = c.kind ? c.answers.kind?.probabilities?.[c.kind] : undefined;
      const down = later ? c.bucket === 'ignore' : c.bucket !== 'needs_you';
      if (!down) stay++;
      console.log(
        `${down ? 'MOVES ' : 'STAYS '} ${(down ? c.bucket : item.bucket).padEnd(9)} ${kind}${p ? ` ${Math.round(p * 100)}%` : ''} | ${item.sender ?? item.source}: ${item.title.slice(0, 60)}${c.signals ? ` | wrote-to:${c.signals.owner_has_written_to_sender} tab:${c.signals.gmail_tab}` : ''}${c.why ? ` | ${c.why}` : ''} | needs:${c.answers.needs_owner?.noul?.toFixed(2) ?? '-'} else:${c.answers.someone_else?.noul?.toFixed(2) ?? '-'} | ${(item.preview ?? '').slice(0, 90)}`,
      );
    }
    console.log(
      `${open.length} ${later ? 'Later' : 'needs-you'} items: ${stay} stay, ${open.length - stay} move.`,
    );
    return 0;
  }
  if (command === 'waiting-check') {
    // One Awaiting-reply pass, printed. Writes items: run it on a copy (DATA_DIR=/tmp/copy).
    const { checkWaiting } = await import('./modules/items/waiting.ts');
    const { waitingItems } = await import('./modules/items/store.ts');
    const gw = await gateway(db, console.log);
    if (!gw?.has('composio')) {
      console.error('no Composio connector');
      return 1;
    }
    console.log(await checkWaiting(db, gw, config, console.log));
    for (const w of waitingItems(db))
      console.log(`WAITING  ${w.sender} <${w.senderAddress}> | ${w.title.slice(0, 60)} | ${w.why}`);
    return 0;
  }
  if (command === 'measure-writers') {
    const { measureWriters } = await import('./modules/notes/measure.ts');
    const models = flag('--models')
      ?.split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    return measureWriters(db, config, { count: Number(flag('--count') ?? 20) || 20, models });
  }
  if (command === 'run-now') {
    const kind = rest[0];
    if (!kind) {
      console.error('usage: run-now <timer kind>, e.g. poll.gmail');
      return 1;
    }
    scheduleTimer(db, { kind, ref: rest[1] ?? '', dueAt: Date.now() });
    console.log(`${kind} is due now; it runs on the next drain (any request or the 5-minute tick)`);
    return 0;
  }
  if (command === 'call-check') {
    // Places no call: checks the outbound number and finds or creates the caller agent.
    const gw = await gateway(db, (m) => console.error(m));
    if (!gw?.has('elevenlabs')) {
      console.error('ElevenLabs is not connected to this Sprite');
      return 1;
    }
    const number = await outboundNumber(gw);
    console.log(
      number
        ? `outbound number: ${number.phone_number} (${number.provider ?? '?'})`
        : 'no outbound number',
    );
    const agentId = await callerAgent(gw);
    console.log(`caller agent: ${agentName()} → ${agentId}`);
    return number ? 0 : 1;
  }
  // Whether recordings reach us through the gateway: the newest ElevenLabs conversation's
  // audio, and the newest Browserbase session's replay and downloads. Reads only; prints
  // status, type and size, never content.
  if (command === 'recordings-check') {
    const gw = await gateway(db, (m) => console.error(m));
    if (!gw) return 1;
    if (gw.has('elevenlabs')) {
      const list = await gw.json<{ conversations?: { conversation_id: string }[] }>(
        'elevenlabs',
        '/v1/convai/conversations?page_size=1',
      );
      const id = rest[0] ?? list.conversations?.[0]?.conversation_id;
      if (!id) console.log('elevenlabs: no conversations');
      else {
        const conv = await gw.json<{ has_audio?: boolean; status?: string }>(
          'elevenlabs',
          `/v1/convai/conversations/${encodeURIComponent(id)}`,
        );
        const res = await gw.fetch(
          'elevenlabs',
          `/v1/convai/conversations/${encodeURIComponent(id)}/audio`,
        );
        const bytes = res.ok ? (await res.arrayBuffer()).byteLength : 0;
        console.log(
          `elevenlabs audio: has_audio=${conv.has_audio} status=${conv.status} → ${res.status} ${res.headers.get('content-type') ?? '?'} ${bytes} bytes`,
        );
      }
    } else console.log('elevenlabs: not connected');
    if (gw.has('browserbase')) {
      const sessions = await gw.json<{ id: string; status?: string }[]>(
        'browserbase',
        '/v1/sessions?status=COMPLETED',
      );
      const s = sessions[0];
      if (!s) console.log('browserbase: no completed sessions');
      else
        for (const path of ['replays', 'recording/downloads', 'recording', 'logs']) {
          // A refused path throws with the connector's reason: report it and try the next.
          const res = await gw
            .fetch('browserbase', `/v1/sessions/${s.id}/${path}`)
            .catch((e: { status?: number; bodySnippet?: string }) => e);
          if (res instanceof Response) {
            const body = await res.text();
            console.log(
              `browserbase ${path}: ${res.status} ${res.headers.get('content-type') ?? '?'} ${body.length} chars`,
            );
          } else console.log(`browserbase ${path}: ${res.status} ${res.bodySnippet ?? ''}`);
        }
    } else console.log('browserbase: not connected');
    return 0;
  }
  // The workshop: signed status, the coding agents it can run, and whether Codex is
  // signed in. No job is started.
  if (command === 'workshop-check') {
    const { workshopStatus, workshopConfigured } = await import('./integrations/workshop.ts');
    if (!workshopConfigured(config)) {
      console.error('WORKSHOP_URL / WORKSHOP_SECRET missing: run the installer step "workshop".');
      return 1;
    }
    const s = await workshopStatus(config);
    const codex = s.engines.codex;
    console.log(`workshop ${s.version}${s.busy ? ` (busy: ${s.busy})` : ''}`);
    console.log(
      `codex  ${codex.installed ? codex.version : 'not installed'} · ChatGPT ${codex.chatgpt.signedIn ? `signed in (${codex.chatgpt.plan ?? 'plan ?'})` : 'not signed in'} · API key via connector ${codex.apiKey ? 'yes' : 'no'}`,
    );
    console.log(
      `claude ${s.engines.claude.installed ? s.engines.claude.version : 'not installed'} · API key via connector ${s.engines.claude.apiKey ? 'yes' : 'no'}`,
    );
    console.log(`login  ${s.login.state}`);
    return 0;
  }
  // A full workshop job on a throwaway repo made here (no GitHub, no card): upload, run, follow
  // the steps, read the result back through the same checks the code tasks use.
  if (command === 'workshop-job') {
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const w = await import('./integrations/workshop.ts');
    const auth = rest.includes('--chatgpt') ? 'chatgpt' : 'api_key';
    const dir = mkdtempSync(join(tmpdir(), 'rusuban-check-'));
    const repo = join(dir, 'demo-repo');
    execFileSync('mkdir', ['-p', repo]);
    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify({ name: 'demo', type: 'module', scripts: { test: 'node --test' } }, null, 2),
    );
    writeFileSync(
      join(repo, 'server.js'),
      "import { createServer } from 'node:http';\nexport const app = (req, res) => { res.writeHead(404); res.end('not found'); };\nif (process.argv[1] === new URL(import.meta.url).pathname) createServer(app).listen(3000);\n",
    );
    execFileSync('tar', ['-czf', join(dir, 'repo.tgz'), '-C', dir, 'demo-repo']);
    const id = `check-${Date.now().toString(36)}`;
    const upload = await w.uploadRepo(config, readFileSync(join(dir, 'repo.tgz')));
    rmSync(dir, { recursive: true, force: true });
    await w.startJob(config, {
      id,
      kind: 'code',
      engine: 'codex',
      auth,
      label: 'demo/demo-repo',
      task: 'Add a GET /health route to server.js that answers 200 with JSON {"ok":true}, and a node:test test for it in health.test.js. Run the tests.',
      model: null,
      upload,
      schema: null,
      sample: null,
      baseHtml: null,
    });
    console.log(`job ${id} started (${auth})`);
    let seq = 0;
    const ctrl = new AbortController();
    await w.followJob(
      config,
      id,
      0,
      (e) => {
        seq = e.seq;
        const text =
          e.type === 'command'
            ? `${e.state} ${e.command?.slice(0, 100)}${e.state === 'done' ? ` → ${e.exitCode}` : ''}`
            : (e.text ?? e.status ?? e.error ?? '');
        console.log(
          `  ${String(e.seq).padStart(3)} ${e.type.padEnd(8)} ${String(text).replace(/\s+/g, ' ').slice(0, 140)}`,
        );
      },
      ctrl.signal,
    );
    const r = await w.jobResult(config, id);
    console.log(
      `result: ${r?.status} ${r?.error ?? ''} · ${r?.stat ? `${r.stat.files} files +${r.stat.additions} -${r.stat.deletions}` : ''} · tests: ${r?.tests ? `${r.tests.command.slice(0, 60)} → ${r.tests.exitCode}` : 'none'} · last seq ${seq}`,
    );
    for (const f of r?.files ?? []) console.log(`  ${f.status.padEnd(8)} ${f.mode} ${f.path}`);
    return r?.status === 'done' ? 0 : 1;
  }
  // The GitHub half of a code task, read-only: repo, head commit, tarball, upload to the
  // workshop (stored by hash; no job, no branch, no pull request).
  if (command === 'code-fetch-check') {
    const repo = rest[0];
    const gh = await import('./integrations/github.ts');
    const w = await import('./integrations/workshop.ts');
    const { WORKSHOP } = await import('@rusuban/shared');
    if (!repo || !gh.REPO_NAME.test(repo)) {
      console.error('usage: code-fetch-check owner/name');
      return 1;
    }
    const gw = await gateway(db, console.log);
    if (!gw) return 1;
    const r = await gh.getRepo(gw, repo);
    const head = await gh.headCommit(gw, repo, r.defaultBranch);
    const t0 = Date.now();
    const tar = await gh.downloadTarball(gw, repo, head.sha, WORKSHOP.maxRepoBytes);
    console.log(
      `${r.fullName} ${r.private ? 'private' : 'public'} · ${r.defaultBranch} @ ${head.sha.slice(0, 7)} · tarball ${Math.round(tar.length / 1024)} KB in ${Date.now() - t0} ms`,
    );
    const sha = await w.uploadRepo(config, tar);
    console.log(`uploaded to the workshop as ${sha.slice(0, 12)}…`);
    return 0;
  }
  // The review diff for a stored task, computed as the app will show it (read-only).
  if (command === 'code-diff-check') {
    const { getTask } = await import('./modules/code/code.ts');
    const { reviewDiff } = await import('./modules/code/review-diff.ts');
    const { codeFiles } = await import('./db/schema.ts');
    const { eq } = await import('drizzle-orm');
    const t = rest[0] ? getTask(db, rest[0]) : undefined;
    const gw = await gateway(db, console.log);
    if (!t?.baseSha || !gw) {
      console.error('usage: code-diff-check <task id> (a finished task)');
      return 1;
    }
    const files = db.select().from(codeFiles).where(eq(codeFiles.taskId, t.id)).all();
    const r = await reviewDiff(gw, t.repo, t.baseSha, files);
    console.log(`stored: ${JSON.stringify(t.stat)}  computed: ${JSON.stringify(r.stat)}`);
    console.log(r.diff.split('\n').slice(0, 40).join('\n'));
    return 0;
  }
  if (command === 'browser-check') {
    // Read-only: opens the demo shop, reads one button from the DOM, tries a blocked site, and
    // releases the session. No errand, no clicks.
    const gw = await gateway(db, (m) => console.error(m));
    if (!gw?.has('browserbase')) {
      console.error('Browserbase is not connected to this Sprite');
      return 1;
    }
    const session = await createSession(gw);
    const live = await LiveBrowser.open('check', session.connectUrl, (url) =>
      domainAllowed(url, ['automationexercise.com']),
    );
    try {
      await live.goto('https://automationexercise.com/products');
      const snap = await live.snapshot();
      const ref =
        snap.match(/Add to cart[^\n]*\[ref=(e\d+)\]/i)?.[1] ?? snap.match(/\[ref=(e\d+)\]/)?.[1];
      const facts = ref ? await live.describe(ref) : null;
      console.log(
        `snapshot: ${snap.length} chars · ref ${ref} → ${facts?.tag} "${facts?.text.slice(0, 40)}" inForm=${facts?.inForm}`,
      );
      await live
        .goto('https://example.com/')
        .catch((err) => console.log(`blocked as expected: ${String(err).slice(0, 80)}`));
      console.log(`guard blocked: ${live.blocked.join(', ') || 'nothing'} · still on ${live.url}`);
    } finally {
      await live.close();
      await releaseSession(gw, session.id, (m) => console.error(m));
      console.log('session released');
    }
    return 0;
  }
  if (command === 'brain-check') return brainCheck(db, config);
  if (command === 'flush-ledger') {
    const n = await flushLedger(db, (m) => console.error(m));
    console.log(
      n ? `mirrored ${n} row(s) to Box Rusuban/Ledger/` : 'nothing new (or Box not connected)',
    );
    return 0;
  }
  console.error(
    'commands: pair [--viewer] [--label <name>] · devices · revoke <device-id> · flush-ledger · brain-check · call-check · browser-check · run-now <timer>',
  );
  return 1;
}
