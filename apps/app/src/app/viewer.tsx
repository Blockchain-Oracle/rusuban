import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Copy, Mail } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AgentPill } from '@/components/agent-pill';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { GradientFill } from '@/components/gradient-fill';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useScreenFocused } from '@/lib/focus';
import { timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';
import { openSite } from '@/lib/site';

interface PublicState {
  agent: {
    name: string;
    owner?: string | null;
    state: string;
    version: string;
    awakeSince: number;
  };
  stats: { activity24h: number; wakes24h: number; decided7d: number; pairedDevices: number };
  waiting: { count: number; items: { ask: string; at: number }[] };
  money: { openCount: number; owed: string[]; recovered: string[] };
  jobs: { watchers: number; calls: number; codeTasks: number; errands: number };
  inbox: string | null;
  recent: { kind: string; at: number; title: string; outcome?: string }[];
  pollMs: number;
}

const LIVE_URL = Constants.expoConfig?.extra?.liveAgentUrl as string;
const POLL_MS = 20_000;

/**
 * Viewer mode: Abu's real agent, read-only and redacted by the agent's
 * allowlist, in the Home layout. Polled every 20 s only while visible, never a held-open stream,
 * so a judge's open tab doesn't keep the Sprite awake.
 */
export default function Viewer() {
  const focused = useScreenFocused();
  // A watch-only device watches the agent it paired with; everyone else watches the live demo.
  const { role, agent } = useSession();
  const url = role === 'viewer' && agent ? agent.url : LIVE_URL;
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const q = useQuery({
    queryKey: ['public', url],
    queryFn: () => api<PublicState>({ url, token: null }, '/public/state'),
    refetchInterval: focused ? POLL_MS : false,
    enabled: focused,
  });
  const s = q.data;
  const who = s?.agent?.owner || (url === LIVE_URL ? 'Abu' : 'the owner');
  const whose = who === 'the owner' ? "the owner's" : `${who}'s`;
  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[1100px] gap-5 px-5 py-8">
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-3">
              <Mark size={40} />
              <Text className="font-sans-medium text-[17px] text-ink">Rusuban · live</Text>
            </View>
            <AgentPill
              state={q.isError ? 'offline' : s ? 'awake' : 'waking'}
              detail={s?.agent.version}
            />
          </View>
          <View className="gap-2">
            <Text className="font-sans-medium text-[34px] leading-10 text-muted">
              Watching{' '}
              <Text className="font-sans-medium text-[34px] leading-10 text-ink">
                {whose} agent, live
              </Text>
            </Text>
            <Text className="text-[15px] leading-6 text-muted">
              What the agent is doing right now, with names and messages hidden. Anything it wants
              to send waits for {whose} OK.
            </Text>
          </View>

          <View className={cn('gap-4', wide && 'flex-row items-start')}>
            <View className={cn('gap-4', wide && 'flex-1')}>
              <View className="flex-row gap-3">
                <Stat label="Things done today" value={s ? String(s.stats.activity24h) : '–'} />
                <Stat label={`Waiting on ${who}`} value={s ? String(s.waiting.count) : '–'} dark />
              </View>
              <Waiting s={s} who={who} />
              <Money s={s} who={who} />
              <Jobs s={s} />
            </View>
            <View className={cn('gap-4', wide && 'flex-1')}>
              <EmailTheAgent inbox={s?.inbox ?? null} whose={whose} />
              <View className="gap-1 rounded-card border border-line bg-surface p-2">
                <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
                  <Text className="font-sans-medium text-[15px] text-ink">Live activity</Text>
                  <Text className="text-[12px] text-muted">
                    {s ? `${s.stats.wakes24h} wakes today` : ''}
                  </Text>
                </View>
                {collapse(s?.recent ?? []).map((r) => (
                  <View
                    key={`${r.kind}-${r.at}`}
                    className="flex-row items-center gap-3 rounded-tile px-3 py-2.5"
                  >
                    <View
                      className={cn(
                        'h-2 w-2 rounded-full',
                        r.outcome === 'done'
                          ? 'bg-success'
                          : r.outcome === 'not_run' || r.outcome === 'failed'
                            ? 'bg-danger'
                            : r.outcome === 'uncertain'
                              ? 'bg-orange'
                              : 'bg-cyan',
                      )}
                    />
                    <Text className="flex-1 text-[14px] leading-5 text-ink">
                      {r.title}
                      {r.n > 1 ? (
                        <Text className="text-[12px] text-muted">{`  ×${r.n}`}</Text>
                      ) : null}
                    </Text>
                    <Text className="text-[12px] text-muted">{timeAgo(r.at)}</Text>
                  </View>
                ))}
                {s && s.recent.length === 0 ? (
                  <Text className="px-3 py-4 text-[14px] text-muted">Quiet right now.</Text>
                ) : null}
                {q.isError ? (
                  <Text className="px-3 py-4 text-[14px] text-danger">
                    The agent is unreachable. Try again soon.
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
          <View className="flex-row flex-wrap gap-3">
            <Button size="lg" onPress={() => router.push('/try')}>
              <Text>Try your own for 24 hours</Text>
            </Button>
            <Button variant="outline" size="lg" onPress={() => router.push('/connect')}>
              <Text>Connect my own agent</Text>
            </Button>
            <Button variant="outline" size="lg" onPress={() => openSite('/setup')}>
              <Text>Set up your own</Text>
            </Button>
            <Button variant="ghost" size="lg" onPress={() => openSite('/docs')}>
              <Text>Read the docs</Text>
            </Button>
          </View>
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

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

function Waiting({ s, who }: { s?: PublicState; who: string }) {
  if (!s?.waiting.items.length) return null;
  return (
    <View className="gap-2 rounded-card border border-line bg-surface p-5">
      <Text className="font-sans-medium text-[15px] text-ink">Waiting on {who}</Text>
      {s.waiting.items.map((w) => (
        <View key={`${w.ask}-${w.at}`} className="flex-row items-center gap-3">
          <View className="h-7 w-7 items-center justify-center rounded-tile bg-primary/10">
            <View className="h-2 w-2 rounded-full bg-primary" />
          </View>
          <Text className="flex-1 text-[14px] text-ink">
            Wants to <Text className="font-sans-medium text-[14px] text-ink">{w.ask}</Text>
          </Text>
          <Text className="text-[12px] text-muted">{timeAgo(w.at)}</Text>
        </View>
      ))}
    </View>
  );
}

function Money({ s, who }: { s?: PublicState; who: string }) {
  if (!s || (!s.money.owed.length && !s.money.recovered.length)) return null;
  return (
    <View className="overflow-hidden rounded-card">
      <GradientFill from="#FC9C06" to="#FDC93A" />
      <View className="gap-1 p-5">
        <Text className="font-sans-medium text-[15px] text-night">Money it found for {who}</Text>
        <Text className="font-sans-semibold text-[36px] leading-[42px] text-night">
          {s.money.owed[0] ?? s.money.recovered[0]}
        </Text>
        <Text className="text-[14px] text-night/70">
          {s.money.owed.length > 1 ? `+ ${s.money.owed.slice(1).join(' + ')} · ` : ''}
          {s.money.openCount} open case{s.money.openCount === 1 ? '' : 's'}
          {s.money.recovered.length ? ` · ${s.money.recovered.join(' + ')} back` : ''}
        </Text>
      </View>
    </View>
  );
}

function Jobs({ s }: { s?: PublicState }) {
  if (!s) return null;
  const rows = [
    { label: 'Pages watched', n: s.jobs.watchers },
    { label: 'Phone calls', n: s.jobs.calls },
    { label: 'Code tasks', n: s.jobs.codeTasks },
    { label: 'Web errands', n: s.jobs.errands },
  ];
  return (
    <View className="flex-row flex-wrap gap-3">
      {rows.map((r) => (
        <View
          key={r.label}
          className="min-w-[140px] flex-1 gap-1 rounded-card border border-line bg-surface p-4"
        >
          <Text className="font-sans-medium text-[24px] text-ink">{r.n}</Text>
          <Text className="text-[13px] text-muted">{r.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Judges can see the approval loop with their own mail. */
function EmailTheAgent({ inbox, whose }: { inbox: string | null; whose: string }) {
  const [copied, setCopied] = useState(false);
  if (!inbox) return null;
  return (
    <View className="gap-3 rounded-card bg-night p-5">
      <View className="flex-row items-center gap-2">
        <Mail size={16} color="#1EC7FA" />
        <Text className="font-sans-medium text-[15px] text-white">Email the agent</Text>
      </View>
      <Text className="text-[14px] leading-5 text-white/70">
        Write to it. Jev sorts your mail within minutes, the agent drafts a reply, and the reply
        waits for {whose} OK before it reaches you. Watch it happen here.
      </Text>
      <Pressable
        onPress={async () => {
          await Clipboard.setStringAsync(inbox);
          setCopied(true);
        }}
        className="flex-row items-center gap-2 self-start rounded-xl bg-white/10 px-3 py-2 active:opacity-80"
        accessibilityLabel="Copy the agent's email address"
      >
        <Text selectable className="text-[15px] text-white">
          {inbox}
        </Text>
        <Copy size={14} color="#FFFFFF" />
      </Pressable>
      {copied ? <Text className="text-[12px] text-cyan">Copied</Text> : null}
    </View>
  );
}

function Stat({ label, value, dark }: { label: string; value: string; dark?: boolean }) {
  return (
    <View
      className={
        dark
          ? 'flex-1 gap-2 rounded-card bg-night p-5'
          : 'flex-1 gap-2 rounded-card border border-line bg-surface p-5'
      }
    >
      <Text
        className={
          dark ? 'font-sans-medium text-[34px] text-white' : 'font-sans-medium text-[34px] text-ink'
        }
      >
        {value}
      </Text>
      <Text className={dark ? 'text-[13px] text-white/60' : 'text-[13px] text-muted'}>{label}</Text>
    </View>
  );
}
