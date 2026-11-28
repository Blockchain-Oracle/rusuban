import { MS, STREAM } from '@rusuban/shared';
import { clock } from './clock.ts';
import { pruneEvents } from './events.ts';
import { gateway, invalidateGateway } from './gateway.ts';
import { onTimer } from './worker.ts';
// Modules that register their own timer handlers on import.
import '../approvals/timers.ts';
import '../brain/resume.ts';
import '../modules/calls/calls.ts';
import '../modules/items/box.ts';
import '../modules/items/brief.ts';
import '../modules/items/prep.ts';
import '../modules/items/slack.ts';
import '../modules/items/sources.ts';
import '../modules/items/triage.ts';
import '../modules/items/waiting.ts';
import '../modules/money/scan.ts';
import '../modules/visitors/visitors.ts';
import '../modules/watchers/watchers.ts';
import './ledger.ts';
import './push.ts';

onTimer('events.prune', async (_timer, { db }) => {
  pruneEvents(db, clock.now() - STREAM.eventsRetentionMs);
  return clock.now() + MS.day;
});

onTimer('gateway.refresh', async (_timer, { db, log }) => {
  invalidateGateway();
  await gateway(db, log);
  return clock.now() + MS.hour;
});

export { ensureSystemTimers } from './system-timers.ts';
