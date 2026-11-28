import { INSTALLER, MS, REWIND, SPRITE } from '@rusuban/shared';
import { insideSprite } from '@rusuban/sprites';
import { and, desc, eq, gte, lt, type SQL, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { ACTION_KINDS } from '../approvals/kinds.ts';
import { getApproval, issuedCode, proposeDeviceCard, proposeRuleCard } from '../approvals/store.ts';
import { createPairingCode, listDevices } from '../auth/pairing.ts';
import { BRAIN_PROVIDERS, type BrainProvider } from '../brain/models.ts';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { gateway } from '../core/gateway.ts';
import { localParts, ownerZone } from '../core/localtime.ts';
import { isCloud } from '../core/mode.ts';
import { quietHours, quietUntil, setQuietHours } from '../core/quiet.ts';
import { checkpointNow, checkpoints, startRewind } from '../core/rewind.ts';
import { getSetting, setSetting } from '../core/settings.ts';
import { scheduleTimer } from '../core/timers.ts';
import { activity, calls, errands, usage } from '../db/schema.ts';
import {
  EraseBusy,
  eraseEverything,
  remotePending,
  retryRemoteErase,
} from '../modules/account/erase.ts';
import {
  checkAgain,
  disconnectSource,
  listConnections,
  reconnectSource,
} from '../modules/connections/connections.ts';
import {
  editMemory,
  forgetMemory,
  forgetSource,
  listMemories,
  memorySources,
  remember,
  setMemoryOff,
} from '../modules/memory/memory.ts';
import { PREP_SETTING, prepEnabled } from '../modules/notes/prep.ts';
import {
  createRoutine,
  deleteRoutine,
  listRoutines,
  rescheduleAll,
  routineHistory,
  runNow,
  setRoutineEnabled,
  undoRoutine,
  undoSystemRoutine,
  updateRoutine,
  updateSystemRoutine,
} from '../modules/routines/routines.ts';
import { definitionSchema, HHMM } from '../modules/routines/schedule.ts';
import { addStrictRule, listRules, revokeRule, whatWouldHappen } from '../modules/rules/rules.ts';
import { search } from '../modules/search/search.ts';
import { setMonthlyLimit, usageThisMonth } from '../modules/usage/usage.ts';
import type { AppEnv, Deps } from './context.ts';

/**
 * The You area: settings, memory, rules, routines, activity, usage,
 * connections, devices, the agent and Rewind, and search. Owner devices only (api.ts).
 */

const MODEL_ID = z.string().regex(/^[\w.:/-]{1,80}$/);
const ZONES = new Set(Intl.supportedValuesOf('timeZone'));

const settingsBody = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  /** Show the first name on the public live view and in replies to visitors. */
  nameOnLiveView: z.boolean().optional(),
  timezone: z
    .string()
    .refine((tz) => ZONES.has(tz) || tz === 'UTC', 'unknown timezone')
    .optional(),
  briefTime: HHMM.optional(),
  /** The agent prepares the next step on its own for things that need you (cards still ask). */
  prepares: z.boolean().optional(),
  provider: z.enum(BRAIN_PROVIDERS as [BrainProvider, ...BrainProvider[]]).optional(),
  models: z
    .object({
      provider: z.enum(BRAIN_PROVIDERS as [BrainProvider, ...BrainProvider[]]),
      brain: MODEL_ID.optional(),
      fast: MODEL_ID.optional(),
    })
    .optional(),
});

const OUTCOMES: Record<string, SQL> = {
  done: sql`${activity.outcome} = 'done'`,
  not_done: sql`${activity.outcome} in ('not_run', 'failed')`,
  uncertain: sql`${activity.outcome} = 'uncertain'`,
  info: sql`${activity.outcome} = 'info'`,
};
const RANGES: Record<string, number> = { '24h': MS.day, '7d': 7 * MS.day, '30d': 30 * MS.day };

function activityFilter(q: Record<string, string | undefined>): SQL | undefined {
  const words =
    (q.q ?? '')
      .toLowerCase()
      .match(/[\p{L}\p{N}@.'-]{2,}/gu)
      ?.slice(0, 6) ?? [];
  return and(
    // Check-ins and restarts are noise in the list (wakes have the heatmap); ask by kind to see them.
    q.kind ? undefined : sql`${activity.kind} not in ('tick', 'boot')`,
    q.kind ? eq(activity.kind, q.kind) : undefined,
    q.source ? eq(activity.source, q.source) : undefined,
    q.outcome && OUTCOMES[q.outcome] ? OUTCOMES[q.outcome] : undefined,
    q.startedBy ? eq(activity.startedBy, q.startedBy as 'you') : undefined,
    q.range && RANGES[q.range] ? gte(activity.at, clock.now() - (RANGES[q.range] ?? 0)) : undefined,
    ...words.map(
      (w) =>
        sql`lower(${activity.title} || ' ' || coalesce(${activity.basis}, '')) like ${`%${w}%`}`,
    ),
  );
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  // Quote everything; a leading = + - @ is neutralised so a spreadsheet never runs it.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function youRoutes({ db, config, log, worker }: Deps) {
  const app = new Hono<AppEnv>();
  const kick = (why: string) => void worker.kick(why).catch((e) => log(`[worker] ${String(e)}`));

  /** The You hub in one call: a line of live state per screen. */
  app.get('/you', (c) => {
    const tz = ownerZone(db);
    const dayStart = clock.now() - ((clock.now() + localParts(clock.now(), tz).offsetMs) % MS.day);
    const today =
      db
        .select({ n: sql<number>`count(*)` })
        .from(activity)
        .where(and(gte(activity.at, dayStart), sql`${activity.kind} not in ('tick', 'boot')`))
        .get()?.n ?? 0;
    const last = db
      .select({ title: activity.title, at: activity.at })
      .from(activity)
      .where(sql`${activity.kind} not in ('tick', 'boot')`)
      .orderBy(desc(activity.id))
      .get();
    const routines = listRoutines(db);
    const next = routines
      .filter((r) => r.enabled && r.nextRunAt)
      .sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0))[0];
    const u = usageThisMonth(db);
    const r = listRules(db);
    const mem = memorySources(db);
    return c.json({
      activity: { today, last: last ?? null },
      usage: { spentMicros: u.spentMicros, limitUsd: u.limitUsd },
      routines: {
        on: routines.filter((x) => x.enabled).length,
        total: routines.length,
        next: next ? { title: next.title, at: next.nextRunAt } : null,
      },
      memory: { facts: mem.reduce((n, m) => n + m.count, 0), sources: mem.map((m) => m.source) },
      connections: listConnections(db, config).map((x) => ({
        id: x.id,
        logo: x.logo,
        name: x.name,
        state: x.state,
        group: x.group,
      })),
      rules: {
        yours: r.rules.length,
        allowances: r.allowances.length,
        pending: r.pending.length,
        floor: r.floor.length,
      },
      devices: listDevices(db).filter((d) => !d.revokedAt).length,
      agent: { version: config.RUSUBAN_VERSION, url: config.PUBLIC_URL ?? null },
      settings: { name: getSetting<string>(db, 'owner.name') ?? null, timezone: tz },
    });
  });

  // ── Settings ──────────────────────────────────────────────────────────────
  /**
   * Leave (You → Settings). On Rusuban Cloud: delete this agent and everything it kept — the hub
   * stops it, deletes its folder, its sign-in and its connected apps (the app waits for "gone").
   * On your own agent: erase all data; the Sprite, its connectors and this device stay, and the
   * answer says so. Only the owner, with the word typed to confirm.
   */
  app.post('/account/delete', async (c) => {
    if (c.get('device').role !== 'owner') return c.json({ error: 'owner_only' }, 403);
    const body = z
      .object({ confirm: z.literal('delete') })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'confirm' }, 400);
    if (!isCloud() || !config.HUB_URL || !config.HUB_SECRET || !config.WORKSPACE_ID)
      return c.json({ error: 'own_agent' }, 400);
    const res = await fetch(
      `${config.HUB_URL}/w/${encodeURIComponent(config.WORKSPACE_ID)}/_hub/delete`,
      {
        method: 'POST',
        headers: { 'x-workspace-secret': config.HUB_SECRET },
        signal: AbortSignal.timeout(15_000),
      },
    ).catch(() => null);
    if (!res?.ok) return c.json({ error: 'hub_unreachable' }, 502);
    return c.json({ deleting: true }, 202);
  });

  /** What an earlier erase still owes on Pinecone (the sheet shows it when opened again). */
  app.get('/account/erase', (c) => {
    if (c.get('device').role !== 'owner') return c.json({ error: 'owner_only' }, 403);
    return c.json({ remotePending: remotePending(db) });
  });

  /** Try the Pinecone part of an erase again now (it also retries on its own). */
  app.post('/account/erase/retry', async (c) => {
    if (c.get('device').role !== 'owner') return c.json({ error: 'owner_only' }, 403);
    const gw = await gateway(db, log).catch(() => null);
    return c.json({ remotePending: await retryRemoteErase(db, gw) });
  });

  app.post('/account/erase', async (c) => {
    if (c.get('device').role !== 'owner') return c.json({ error: 'owner_only' }, 403);
    const body = z
      .object({ confirm: z.literal('erase') })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'confirm' }, 400);
    if (isCloud()) return c.json({ error: 'cloud' }, 400);
    const gw = await gateway(db, log).catch(() => null);
    let erased: Awaited<ReturnType<typeof eraseEverything>>;
    try {
      erased = await eraseEverything(db, config, gw);
    } catch (err) {
      if (err instanceof EraseBusy) return c.json({ error: 'busy', message: err.message }, 409);
      throw err;
    }
    return c.json({
      erased,
      // Memory on Pinecone not cleared yet: said plainly, retried until it is.
      remotePending: erased.remotePending,
      kept: [
        'Your agent’s Sprite, its connectors and the accounts it is connected to',
        'This device and your other paired devices',
        'Settings like your time zone, and this month’s usage',
        'The record of what was already sent, so nothing is ever sent twice',
        'Copies outside the agent: the Box ledger, Rewind checkpoints, files saved to Drive or Box',
      ],
    });
  });

  /** The first-run tour, seen or skipped: per account, so a second device doesn't show it again. */
  app.get('/tour', (c) => c.json({ done: getSetting<boolean>(db, 'tour.done') === true }));
  app.post('/tour', (c) => {
    setSetting(db, 'tour.done', true);
    return c.json({ ok: true });
  });

  app.get('/settings', (c) => {
    const overrides =
      getSetting<Record<string, { brain?: string; fast?: string }>>(db, 'models') ?? {};
    return c.json({
      name: getSetting<string>(db, 'owner.name') ?? null,
      nameOnLiveView: getSetting<boolean>(db, 'public.showName') === true,
      timezone: ownerZone(db),
      briefTime: getSetting<string>(db, 'brief.time') ?? '08:00',
      prepares: prepEnabled(db),
      quiet: quietHours(db),
      provider: getSetting<string>(db, 'brain.provider') ?? config.BRAIN_PROVIDER ?? null,
      providers: BRAIN_PROVIDERS,
      overrides,
      version: config.RUSUBAN_VERSION,
    });
  });

  app.put('/settings', async (c) => {
    const body = settingsBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      return c.json({ error: 'bad_request', detail: body.error.issues[0]?.message }, 400);
    const b = body.data;
    if (b.name) setSetting(db, 'owner.name', b.name);
    if (b.nameOnLiveView !== undefined) setSetting(db, 'public.showName', b.nameOnLiveView);
    if (b.timezone) {
      setSetting(db, 'owner.timezone', b.timezone);
      rescheduleAll(db);
    }
    if (b.briefTime) updateSystemRoutine(db, 'brief.daily', { time: b.briefTime });
    if (b.prepares !== undefined) setSetting(db, PREP_SETTING, b.prepares);
    if (b.provider) setSetting(db, 'brain.provider', b.provider);
    if (b.models) {
      const all = getSetting<Record<string, { brain?: string; fast?: string }>>(db, 'models') ?? {};
      all[b.models.provider] = { brain: b.models.brain, fast: b.models.fast };
      setSetting(db, 'models', all);
    }
    recordActivity(db, {
      kind: 'settings_changed',
      title: 'Changed settings',
      startedBy: 'you',
      outcome: 'done',
      detail: { fields: Object.keys(b) },
    });
    return c.json({ ok: true });
  });

  // ── Memory ────────────────────────────────────────────────────────────────
  app.get('/memory', async (c) => {
    const gw = await gateway(db, log);
    return c.json({
      sources: memorySources(db),
      pinecone: Boolean(gw?.has('pinecone')),
      items: listMemories(db, { source: c.req.query('source'), q: c.req.query('q') }),
    });
  });

  app.post('/memory', async (c) => {
    const body = z
      .object({ fact: z.string().trim().min(3).max(400) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const m = await remember(db, await gateway(db, log), {
      source: 'you',
      fact: body.data.fact,
      provenance: { addedBy: c.get('device').id },
    });
    recordActivity(db, {
      kind: 'memory_saved',
      title: 'Added a fact by hand',
      startedBy: 'you',
      outcome: 'done',
      source: 'you',
      detail: { memoryId: m.id },
    });
    return c.json({ item: m });
  });

  app.patch('/memory/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const body = z
      .object({ fact: z.string().trim().min(3).max(600).optional(), off: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success || !Number.isInteger(id)) return c.json({ error: 'bad_request' }, 400);
    let row = null;
    if (body.data.fact) row = await editMemory(db, await gateway(db, log), id, body.data.fact);
    if (body.data.off !== undefined) row = setMemoryOff(db, id, body.data.off);
    return row ? c.json({ item: row }) : c.json({ error: 'not_found' }, 404);
  });

  app.delete('/memory/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id)) return c.json({ error: 'bad_request' }, 400);
    const ok = await forgetMemory(db, await gateway(db, log), id);
    return ok ? c.json({ ok }) : c.json({ error: 'not_found' }, 404);
  });

  /** Forget a whole source: irreversible, so the body repeats the source name. */
  app.post('/memory/forget-source', async (c) => {
    const body = z
      .object({ source: z.string().min(1).max(40), confirm: z.string() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success || body.data.confirm !== body.data.source)
      return c.json({ error: 'bad_request' }, 400);
    const n = await forgetSource(db, await gateway(db, log), body.data.source);
    return c.json({ forgotten: n });
  });

  // ── Rules ─────────────────────────────────────────────────────────────────
  app.get('/rules', (c) => c.json(listRules(db)));

  app.post('/rules', async (c) => {
    const body = z
      .object({
        kind: z.string().refine((k) => ACTION_KINDS.has(k), 'unknown action'),
        target: z.string().trim().min(1).max(200),
        effect: z.enum(['allow', 'ask', 'deny']),
        note: z.string().max(200).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const { kind, target, effect, note } = body.data;
    if (effect === 'allow') {
      // Floor kinds always ask: no rule lifts them.
      if (ACTION_KINDS.get(kind)?.floor) return c.json({ error: 'locked' }, 409);
      const card = proposeRuleCard(db, {
        kind,
        target,
        requestedByDeviceId: c.get('device').id,
        note,
      });
      return c.json({ card: { id: card.id } }, 202);
    }
    const row = addStrictRule(db, { kind, target, effect, note });
    return c.json({ rule: { id: row.id } });
  });

  app.delete('/rules/:id', (c) => {
    const id = Number(c.req.param('id'));
    return Number.isInteger(id) && revokeRule(db, id)
      ? c.json({ ok: true })
      : c.json({ error: 'not_found' }, 404);
  });

  app.post('/rules/what-if', async (c) => {
    const body = z
      .object({
        kind: z.string(),
        target: z.string().max(200).default('*'),
        text: z.string().max(1000).optional(),
        untrusted: z.boolean().default(false),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const r = await whatWouldHappen(db, await gateway(db, log), config, {
      kind: body.data.kind,
      target: body.data.target,
      ownerText: body.data.text?.trim() || null,
      untrusted: body.data.untrusted,
    });
    return r ? c.json(r) : c.json({ error: 'unknown_action' }, 400);
  });

  // ── Routines ──────────────────────────────────────────────────────────────
  app.get('/routines', (c) =>
    c.json({ items: listRoutines(db), quiet: quietHours(db), timezone: ownerZone(db) }),
  );

  app.post('/routines', async (c) => {
    const body = z
      .object({ definition: definitionSchema })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      return c.json({ error: 'bad_request', detail: body.error.issues[0]?.message }, 400);
    const r = createRoutine(db, body.data.definition, 'you');
    return c.json({ id: r.id });
  });

  app.put('/routines/:id', async (c) => {
    const body = z
      .object({ definition: definitionSchema })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      return c.json({ error: 'bad_request', detail: body.error.issues[0]?.message }, 400);
    return updateRoutine(db, c.req.param('id'), body.data.definition)
      ? c.json({ ok: true })
      : c.json({ error: 'not_found' }, 404);
  });

  app.post('/routines/:id/undo', (c) =>
    undoRoutine(db, c.req.param('id'))
      ? c.json({ ok: true })
      : c.json({ error: 'nothing_to_undo' }, 409),
  );

  app.post('/routines/:id/enabled', async (c) => {
    const body = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    return setRoutineEnabled(db, c.req.param('id'), body.data.enabled)
      ? c.json({ ok: true })
      : c.json({ error: 'not_found' }, 404);
  });

  app.delete('/routines/:id', (c) =>
    deleteRoutine(db, c.req.param('id'))
      ? c.json({ ok: true })
      : c.json({ error: 'not_found' }, 404),
  );

  app.put('/routines/system/:kind', async (c) => {
    const body = z
      .object({
        enabled: z.boolean().optional(),
        everyMinutes: z.number().int().positive().optional(),
        time: HHMM.optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const ok = updateSystemRoutine(db, c.req.param('kind'), body.data);
    if (ok) kick('routine.change');
    return ok ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
  });

  app.post('/routines/system/:kind/undo', (c) =>
    undoSystemRoutine(db, c.req.param('kind'))
      ? c.json({ ok: true })
      : c.json({ error: 'nothing_to_undo' }, 409),
  );

  app.post('/routines/run', async (c) => {
    const body = z
      .object({ key: z.string().max(120) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    if (!runNow(db, body.data.key)) return c.json({ error: 'not_found' }, 404);
    kick('routine.run-now');
    return c.json({ ok: true });
  });

  app.get('/routines/history', (c) =>
    c.json({ items: routineHistory(db, c.req.query('key') ?? '') }),
  );

  app.put('/quiet', async (c) => {
    const body = z
      .object({ enabled: z.boolean(), start: HHMM, end: HHMM })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    setQuietHours(db, body.data);
    // Held pushes follow the new hours: out now if quiet just ended, else at the new end.
    scheduleTimer(db, { kind: 'push.release', dueAt: quietUntil(db) ?? clock.now() });
    kick('quiet');
    recordActivity(db, {
      kind: 'settings_changed',
      title: body.data.enabled
        ? `Quiet hours ${body.data.start}–${body.data.end}`
        : 'Quiet hours off',
      startedBy: 'you',
      outcome: 'done',
    });
    return c.json({ ok: true });
  });

  // ── Activity ──────────────────────────────────────────────────────────────
  app.get('/activity', (c) => {
    const q = c.req.query();
    const before = Number(q.before ?? 0);
    const limit = Math.min(Number(q.limit ?? 50) || 50, 100);
    const rows = db
      .select()
      .from(activity)
      .where(and(activityFilter(q), before > 0 ? lt(activity.id, before) : undefined))
      .orderBy(desc(activity.id))
      .limit(limit)
      .all();
    return c.json({ items: rows, nextBefore: rows.length === limit ? rows.at(-1)?.id : null });
  });

  app.get('/activity/facets', (c) => {
    const since = clock.now() - 30 * MS.day;
    const kinds = db
      .select({ kind: activity.kind, n: sql<number>`count(*)` })
      .from(activity)
      .where(and(gte(activity.at, since), sql`${activity.kind} != 'tick'`))
      .groupBy(activity.kind)
      .orderBy(sql`count(*) desc`)
      .all();
    const sources = db
      .select({ source: activity.source, n: sql<number>`count(*)` })
      .from(activity)
      .where(and(gte(activity.at, since), sql`${activity.source} is not null`))
      .groupBy(activity.source)
      .all();
    return c.json({ kinds, sources });
  });

  /** Wakes and actions per local day and hour (the dot grid). */
  app.get('/activity/heatmap', (c) => {
    const days = c.req.query('days') === '30' ? 30 : 7;
    const since = clock.now() - days * MS.day;
    const tz = ownerZone(db);
    const cells = new Map<string, { wakes: number; actions: number }>();
    const bucket = (at: number) => {
      const p = localParts(at, tz);
      const hour = Math.floor(((at + p.offsetMs) % MS.day) / MS.hour);
      return `${p.day}|${hour}`;
    };
    for (const w of db
      .select({ at: usage.at })
      .from(usage)
      .where(and(eq(usage.service, 'sprite'), eq(usage.unit, 'wake'), gte(usage.at, since)))
      .all()) {
      const k = bucket(w.at);
      const cell = cells.get(k) ?? { wakes: 0, actions: 0 };
      cell.wakes++;
      cells.set(k, cell);
    }
    for (const a of db
      .select({ at: activity.at })
      .from(activity)
      .where(and(gte(activity.at, since), sql`${activity.kind} not in ('tick', 'boot')`))
      .all()) {
      const k = bucket(a.at);
      const cell = cells.get(k) ?? { wakes: 0, actions: 0 };
      cell.actions++;
      cells.set(k, cell);
    }
    return c.json({
      days,
      timezone: tz,
      cells: [...cells].map(([k, v]) => {
        const [day, hour] = k.split('|');
        return { day, hour: Number(hour), ...v };
      }),
    });
  });

  app.get('/activity/export', (c) => {
    const rows = db
      .select()
      .from(activity)
      .where(activityFilter(c.req.query()))
      .orderBy(desc(activity.id))
      .limit(10_000)
      .all();
    const head = ['time', 'what', 'kind', 'outcome', 'started_by', 'source', 'you_said', 'detail'];
    const lines = [
      head.join(','),
      ...rows.map((r) =>
        [
          new Date(r.at).toISOString(),
          r.title,
          r.kind,
          r.outcome,
          r.startedBy,
          r.source,
          r.basis,
          r.detail,
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    return c.body(`${lines.join('\r\n')}\r\n`, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="rusuban-activity-${new Date(clock.now()).toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
    });
  });

  // ── Usage ─────────────────────────────────────────────────────────────────
  app.get('/usage', (c) => {
    const u = usageThisMonth(db);
    // Each job's name and screen, for "By job" (calls, errands, chat runs).
    const callRows = db.select({ id: calls.id, business: calls.business }).from(calls).all();
    const errandRows = db.select({ id: errands.id, plan: errands.plan }).from(errands).all();
    const named = new Map<string, { label: string; href: string }>([
      ...callRows.map(
        (r) => [r.id, { label: `Call ${r.business}`, href: `/call/${r.id}` }] as const,
      ),
      ...errandRows.map((r) => [r.id, { label: r.plan.goal, href: `/errand/${r.id}` }] as const),
    ]);
    return c.json({
      ...u,
      jobs: u.jobs.map((j) => ({
        ...j,
        ...(named.get(j.jobId) ?? { label: 'A job', href: null }),
      })),
    });
  });

  app.put('/usage/limit', async (c) => {
    const body = z
      .object({ usd: z.number().positive().max(100_000).nullable() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    // Cloud runs on shared credits: the limit can go down, never off or past the workspace's cap.
    const cap = config.MODE === 'cloud' ? (config.CAP_MONTHLY_USD ?? 0) : null;
    if (cap !== null && (body.data.usd === null || body.data.usd > cap))
      return c.json({ error: 'cloud_cap', cap }, 403);
    setMonthlyLimit(db, body.data.usd);
    recordActivity(db, {
      kind: 'settings_changed',
      title:
        body.data.usd === null ? 'Removed the monthly limit' : `Monthly limit $${body.data.usd}`,
      startedBy: 'you',
      outcome: 'done',
    });
    kick('usage.limit');
    return c.json({ ok: true });
  });

  // ── Connections ───────────────────────────────────────────────────────────
  app.get('/connections', async (c) => {
    // What each connector may reach, from the live gateway list.
    const gw = await gateway(db, log);
    const scopes = new Map((gw?.connections ?? []).map((x) => [x.provider, x.scopes ?? []]));
    return c.json({
      items: listConnections(db, config).map((x) => ({
        ...x,
        scopes: scopes.get(x.provider) ?? [],
      })),
    });
  });

  app.post('/connections/check', async (c) => {
    const only = c.req.query('id');
    await checkAgain(db, config, log, only);
    return c.json({ items: listConnections(db, config) });
  });

  app.post('/connections/:id/disconnect', async (c) => {
    const body = z.object({ confirm: z.string() }).safeParse(await c.req.json().catch(() => null));
    const id = c.req.param('id');
    if (!body.success || body.data.confirm !== id) return c.json({ error: 'bad_request' }, 400);
    const r = await disconnectSource(db, log, id);
    return r ? c.json(r) : c.json({ error: 'not_a_source' }, 400);
  });

  app.post('/connections/:id/reconnect', (c) => {
    const ok = reconnectSource(db, c.req.param('id'));
    if (ok) kick('connections.reconnect');
    return ok ? c.json({ ok }) : c.json({ error: 'not_a_source' }, 400);
  });

  // ── Devices: add ──────────────────────────────────────────────────────────
  app.post('/devices/add', async (c) => {
    const body = z
      .object({ label: z.string().trim().min(1).max(60), role: z.enum(['owner', 'viewer']) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const me = c.get('device');
    if (body.data.role === 'viewer') {
      // A viewer only watches the redacted live view: no card needed.
      const code = createPairingCode(db, { role: 'viewer', label: body.data.label });
      recordActivity(db, {
        kind: 'device_code',
        title: `Made a viewer code for "${body.data.label}"`,
        startedBy: 'you',
        outcome: 'done',
      });
      return c.json({ code: code.code, expiresAt: code.expiresAt, role: 'viewer' });
    }
    const others = listDevices(db).filter(
      (d) => !d.revokedAt && d.role === 'owner' && d.id !== me.id,
    );
    // Rusuban Cloud: another device joins by signing in with the agent's email (a trial keeps
    // it first); there is no Mac setup to make a code on.
    if (config.MODE === 'cloud' && others.length === 0)
      return c.json({ signIn: true, kept: config.WORKSPACE_KIND === 'kept' });
    if (others.length === 0)
      // Only one owner device: the card could never be confirmed. Pair from the Mac instead.
      return c.json({
        needsMac: true,
        command: INSTALLER.step('pair'),
      });
    const card = proposeDeviceCard(db, { requestedByDeviceId: me.id, label: body.data.label });
    return c.json({ card: { id: card.id } }, 202);
  });

  app.get('/devices/add/:approvalId', (c) => {
    const id = c.req.param('approvalId');
    const a = getApproval(db, id);
    if (a?.kind !== 'device.add') return c.json({ error: 'not_found' }, 404);
    const issued = issuedCode(id);
    return c.json({
      status: a.status,
      code: issued?.code ?? null,
      expiresAt: issued?.expiresAt ?? null,
    });
  });

  // ── The agent: checkpoints and Rewind ─────────────────────────────────────
  app.get('/agent', async (c) => {
    let list: Awaited<ReturnType<typeof checkpoints>> = [];
    let checkpointError: string | null = null;
    try {
      // Cloud: the Sprite's checkpoints are the whole Cloud's, not this agent's.
      if (config.MODE !== 'cloud') list = await checkpoints(db);
    } catch (err) {
      checkpointError = String(err).slice(0, 200);
    }
    const lastRewind = db
      .select()
      .from(activity)
      .where(sql`${activity.kind} in ('rewind_started', 'rewind_applied')`)
      .orderBy(desc(activity.id))
      .get();
    return c.json({
      // On Cloud this agent is a folder and a process on the shared Cloud Sprite, not a Sprite.
      cloud: config.MODE === 'cloud',
      name: config.MODE === 'cloud' ? 'Rusuban Cloud' : SPRITE.agentName,
      url: config.PUBLIC_URL ?? null,
      version: config.RUSUBAN_VERSION,
      insideSprite: insideSprite(),
      startedAt: process.uptime ? clock.now() - Math.round(process.uptime() * 1000) : null,
      checkpoints: list.slice(0, REWIND.shown),
      checkpointError,
      lastRewind: lastRewind ?? null,
    });
  });

  // In Rusuban Cloud a checkpoint or a Rewind would cover the whole Cloud Sprite (every workspace
  // and the hub), not this agent: both are off there.
  app.use('/agent/checkpoint', async (c, next) =>
    config.MODE === 'cloud' ? c.json({ error: 'not_in_cloud' }, 403) : next(),
  );
  app.use('/agent/rewind', async (c, next) =>
    config.MODE === 'cloud' ? c.json({ error: 'not_in_cloud' }, 403) : next(),
  );

  app.post('/agent/checkpoint', async (c) => {
    const ok = await checkpointNow(
      `Saved from the app ${new Date(clock.now()).toISOString().slice(0, 16)}`,
    );
    if (ok)
      recordActivity(db, {
        kind: 'checkpoint',
        title: 'Saved a checkpoint',
        startedBy: 'you',
        outcome: 'done',
      });
    return ok ? c.json({ ok }) : c.json({ error: 'checkpoint_failed' }, 502);
  });

  /** Destructive: the body names the checkpoint twice (picked, then typed back). */
  app.post('/agent/rewind', async (c) => {
    const body = z
      .object({ checkpointId: z.string().regex(/^v\d+$/), confirm: z.string() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success || body.data.confirm !== body.data.checkpointId)
      return c.json({ error: 'bad_request' }, 400);
    const r = await startRewind(db, log, worker.idle, body.data.checkpointId, c.get('device').id);
    return r.ok ? c.json(r, 202) : c.json({ error: r.error }, 409);
  });

  // ── Search ────────────────────────────────────────────────────────────────
  app.get('/search', (c) => c.json({ items: search(db, (c.req.query('q') ?? '').slice(0, 120)) }));

  return app;
}
