import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { recoverConversations, wireContinuations } from './brain/runs.ts';
import { runCli } from './cli.ts';
import { loadConfig } from './config.ts';
import { recordActivity } from './core/activity.ts';
import { gateway } from './core/gateway.ts';
import { setFallbackZone } from './core/localtime.ts';
import { vapidKeys } from './core/push.ts';
import { reconcileAtBoot } from './core/rewind.ts';
import { setSetting } from './core/settings.ts';
import { loadSourcesOff } from './core/sources.ts';
import { closeAllStreams } from './core/streams.ts';
import { ensureSystemTimers } from './core/system.ts';
import { createWorker, recoverAtBoot } from './core/worker.ts';
import { dbFile, openDb } from './db/client.ts';
import { wireApps } from './modules/apps/apps.ts';
import { wireCalls } from './modules/calls/calls.ts';
import { wireCode } from './modules/code/code.ts';
import { wireErrands } from './modules/errands/errands.ts';
import { ensureBriefTimer } from './modules/items/brief.ts';
import { backfillItemSummaries, foldThreads, sweepCodeRules } from './modules/items/triage.ts';
import { restoreLinkedAccounts } from './modules/linked/linked.ts';
import { recheckCases, reconcileCases, wireCases } from './modules/money/cases.ts';
import { ensureMoneyTimers } from './modules/money/scan.ts';
import { ensureAgentThreadAtBoot } from './modules/notes/start.ts';
import { installRoutinePolicy } from './modules/routines/routines.ts';
import { setMonthlyLimit } from './modules/usage/usage.ts';

const config = loadConfig();
const db = openDb(dbFile(config.DATA_DIR));
const log = (msg: string) => console.log(msg);
setFallbackZone(config.OWNER_TIMEZONE);
loadSourcesOff(db);
// Gmail, Calendar or Drive connected under You → Apps run on the installer's paths.
restoreLinkedAccounts(db, config);

const command = process.argv[2];
if (command) process.exit(await runCli(db, config, process.argv.slice(2)));

// Boot: recover from whatever the last process left, make sure the housekeeping
// timers exist, then serve. Every cold start is a wake, recorded for the live view.
const { conversations: cut, ...recovered } = recoverAtBoot(db);
recoverConversations(db, cut);
ensureSystemTimers(db);
ensureBriefTimer(db, config.OWNER_TIMEZONE);
ensureAgentThreadAtBoot(db, config);
// A Cloud workspace starts with the hub's monthly AI cap (the owner can't raise it past that).
if (config.MODE === 'cloud' && config.CAP_MONTHLY_USD !== undefined)
  setMonthlyLimit(db, config.CAP_MONTHLY_USD);
// Cloud: replies to try-inbox mail go out from the try inbox (only to mail this agent received).
if (config.MODE === 'cloud' && config.TRY_INBOX)
  setSetting(db, 'agentmail.inbox', { inboxId: config.TRY_INBOX, email: config.TRY_INBOX });
const codeRuled = sweepCodeRules(db);
const folded = foldThreads(db);
if (folded) console.log(`[boot] ${folded} older messages folded into their conversation's row`);
const summarised = backfillItemSummaries(db);
if (summarised) console.log(`[boot] ${summarised} item summaries filled from their notes`);
ensureMoneyTimers(db);
const casesRechecked = recheckCases(db);
const casesReconciled = reconcileCases(db);
wireCases(db);
vapidKeys(db);
recordActivity(db, {
  kind: 'boot',
  title: `Started ${config.RUSUBAN_VERSION}`,
  startedBy: 'system',
  detail: {
    ...recovered,
    codeRuled,
    casesRechecked,
    casesReconciled,
    tickConfigured: Boolean(config.QSTASH_CURRENT_SIGNING_KEY),
  },
});

// Nothing is sent until the Rewind check has read the newest manifest from Box.
const rewound = reconcileAtBoot(db, log);
installRoutinePolicy(config);
const worker = createWorker({ db, config, log });
void rewound.then(() => worker.kick('rewind-check')).catch(() => {});
wireCalls(db, config, log);
wireErrands(db, config, log);
wireCode(db, config, () => gateway(db, log), log);
wireApps(db, config, () => gateway(db, log), log);
wireContinuations(db, (reason) => worker.kick(reason));
const app = createApp({ db, config, worker, log });

const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  log(`[agent] rusuban ${config.RUSUBAN_VERSION} listening on :${info.port}`);
  void worker.kick('boot').catch((err) => log(`[worker] boot drain failed: ${String(err)}`));
});

/** A stuck shutdown is cut off after this long so a restart is never held up. */
const SHUTDOWN_GRACE_MS = 5_000;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log(`[agent] ${signal}, shutting down`);
    // Open SSE streams never end on their own; close them so server.close() can finish.
    closeAllStreams();
    const exit = (code: number) => {
      try {
        db.$client.close();
      } finally {
        process.exit(code);
      }
    };
    server.close(() => exit(0));
    if ('closeIdleConnections' in server) server.closeIdleConnections();
    setTimeout(() => exit(0), SHUTDOWN_GRACE_MS).unref();
  });
}
