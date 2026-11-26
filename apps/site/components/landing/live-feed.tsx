'use client';

import { useEffect, useRef, useState } from 'react';
import { LIVE_AGENT_URL, POLL_MS } from '@/lib/site';
import { cx, Logo } from './ui';

/**
 * The owner's real agent, redacted by its own allowlist (C17, surfaces §7): polled every 20 s only
 * while this section is on screen and the tab is visible, never a held-open stream, so a visitor's
 * open tab doesn't keep the Sprite awake.
 */

interface PublicState {
  agent: { version: string; owner?: string | null };
  stats: { activity24h: number; wakes24h: number; decided7d: number };
  waiting: { count: number; items: { ask: string; at: number }[] };
  money: { openCount: number; owed: string[]; recovered: string[] };
  jobs: { watchers: number; calls: number; codeTasks: number; errands: number };
  inbox: string | null;
  recent: { kind: string; at: number; title: string; outcome?: string }[];
}

/** A poll that hasn't answered in this long is dropped and tried again on the next round. */
const FETCH_TIMEOUT_MS = 12_000;

/** Runs of the same line ("Woke up", "Woke up", …) read as one line with a count. */
function collapse<T extends { title: string; outcome?: string }>(rows: T[]): (T & { n: number })[] {
  const out: (T & { n: number })[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.title === r.title && last.outcome === r.outcome) last.n += 1;
    else out.push({ ...r, n: 1 });
  }
  return out;
}

function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

export function LiveFeed({ full = false }: { full?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PublicState | null>(null);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onScreen = false;
    let stopped = false;
    let inFlight: AbortController | null = null;
    const load = async () => {
      // One request at a time, each with a deadline, so a stalled connection never stops the feed.
      if (stopped || inFlight || !onScreen || document.visibilityState !== 'visible') return;
      const ctrl = new AbortController();
      inFlight = ctrl;
      const deadline = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(`${LIVE_AGENT_URL}/public/state`, {
          cache: 'no-store',
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(String(res.status));
        setState((await res.json()) as PublicState);
        setError(false);
      } catch {
        if (!stopped) setError(true);
      } finally {
        clearTimeout(deadline);
        inFlight = null;
      }
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(load, POLL_MS);
    };
    const io = new IntersectionObserver(([e]) => {
      const was = onScreen;
      onScreen = Boolean(e?.isIntersecting);
      if (onScreen && !was) void load();
    });
    if (ref.current) io.observe(ref.current);
    const vis = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', vis);
    return () => {
      stopped = true;
      clearTimeout(timer);
      inFlight?.abort();
      io.disconnect();
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);

  const recent = collapse(state?.recent ?? []).slice(0, full ? 30 : 9);
  // This feed is the developer's own agent; it names its owner once Settings has a name.
  const who = state?.agent.owner || 'Abu';
  return (
    <div ref={ref} className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Things done today" value={state ? String(state.stats.activity24h) : '–'} />
          <Stat
            label={`Waiting on ${who}`}
            value={state ? String(state.waiting.count) : '–'}
            dark
          />
        </div>
        {state?.waiting.items.length ? (
          <div className="rounded-card border border-line bg-surface p-5">
            <p className="mb-3 text-[15px] font-medium text-ink">Waiting on {who}</p>
            {state.waiting.items.map((w) => (
              <div key={`${w.ask}-${w.at}`} className="flex items-center gap-3 py-1.5 text-[14px]">
                <span className="size-2 rounded-full bg-primary" />
                <span className="flex-1 text-ink">
                  Wants to <b className="font-medium">{w.ask}</b>
                </span>
                <span className="text-[12px] text-muted">{ago(w.at)}</span>
              </div>
            ))}
          </div>
        ) : null}
        {state && (state.money.owed.length || state.money.recovered.length) ? (
          <div
            className="rounded-card p-5 text-black"
            style={{ background: 'linear-gradient(135deg, #FC9C06, #FDC93A)' }}
          >
            <p className="text-[14px] font-medium">Money it found for {who}</p>
            <p className="mt-1 text-[34px] font-semibold leading-none tracking-tight">
              {state.money.owed[0] ?? state.money.recovered[0]}
            </p>
            <p className="mt-1 text-[13px] text-black/70">
              {state.money.owed.slice(1).length
                ? `+ ${state.money.owed.slice(1).join(' + ')} · `
                : ''}
              {state.money.openCount} open case{state.money.openCount === 1 ? '' : 's'}
            </p>
          </div>
        ) : null}
        {state?.inbox ? (
          <div className="rounded-card bg-night p-5 text-white">
            <p className="text-[15px] font-medium">Email the agent</p>
            <p className="mt-1 text-[14px] leading-6 text-white/70">
              Write to it. Jev sorts your mail, the agent drafts a reply, and the reply waits for{' '}
              {who}’s OK before it reaches you. Watch it happen here.
            </p>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(state.inbox ?? '');
                setCopied(true);
              }}
              className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-[14px] transition hover:bg-white/15"
            >
              {state.inbox} {copied ? '· copied' : '· copy'}
            </button>
          </div>
        ) : null}
      </div>
      <div className="rounded-card border border-line bg-surface p-3">
        <div className="flex items-center justify-between px-3 pb-2 pt-2">
          <p className="flex items-center gap-2 text-[15px] font-medium text-ink">
            <span className="relative flex size-2">
              <span
                className={cx(
                  'absolute inline-flex size-full rounded-full opacity-70',
                  error ? 'bg-danger' : 'animate-ping bg-success',
                )}
              />
              <span
                className={cx(
                  'relative inline-flex size-2 rounded-full',
                  error ? 'bg-danger' : 'bg-success',
                )}
              />
            </span>
            {error ? 'The agent is unreachable right now' : 'Live activity'}
          </p>
          <span className="text-[12px] text-muted">
            {state ? `${state.stats.wakes24h} wakes today · ${state.agent.version}` : ''}
          </span>
        </div>
        {!state && !error ? (
          <p className="px-3 py-6 text-[14px] text-muted">Waking the agent…</p>
        ) : null}
        <ul>
          {recent.map((r) => (
            <li
              key={`${r.kind}-${r.at}`}
              className="flex items-center gap-3 rounded-tile px-3 py-2.5"
            >
              <span
                className={cx(
                  'size-2 shrink-0 rounded-full',
                  r.outcome === 'done'
                    ? 'bg-success'
                    : r.outcome === 'uncertain'
                      ? 'bg-orange'
                      : r.outcome === 'not_run' || r.outcome === 'failed'
                        ? 'bg-danger'
                        : 'bg-cyan',
                )}
              />
              <span className="flex-1 text-[14px] leading-5 text-ink">
                {r.title}
                {r.n > 1 ? <span className="ml-1.5 text-[12px] text-muted">×{r.n}</span> : null}
              </span>
              <span className="shrink-0 text-[12px] text-muted">{ago(r.at)}</span>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 px-3 pb-2 pt-3 text-[12px] text-muted">
          <Logo slug="fly" name="Fly.io" size={20} /> Names, addresses and messages never leave the
          agent; this is its own redacted feed.
        </p>
      </div>
    </div>
  );
}

function Stat({ label, value, dark }: { label: string; value: string; dark?: boolean }) {
  return (
    <div
      className={cx(
        'rounded-card p-5',
        dark ? 'bg-night text-white' : 'border border-line bg-surface text-ink',
      )}
    >
      <p className="text-[34px] font-medium leading-none tracking-tight">{value}</p>
      <p className={cx('mt-2 text-[13px]', dark ? 'text-white/60' : 'text-muted')}>{label}</p>
    </div>
  );
}
