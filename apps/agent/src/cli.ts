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
        snap.match(/"Add to cart"[^\n]*\[ref=(e\d+)\]/)?.[1] ?? snap.match(/\[ref=(e\d+)\]/)?.[1];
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
