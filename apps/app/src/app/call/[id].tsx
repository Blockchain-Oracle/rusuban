import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { router, useLocalSearchParams } from 'expo-router';
import { CircleAlert, Pause, Phone, Play, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { DeleteJobButton } from '@/components/delete-job';
import { InlineApproval } from '@/components/inline-approval';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import {
  CALL_STATUS,
  type Call,
  callIsLive,
  useCall,
  useCallAgain,
  useRecordingSource,
} from '@/lib/calls';
import { cn } from '@/lib/cn';
import { useExportPdf } from '@/lib/exports';
import { humanWhen } from '@/lib/format';
import { RequirePaired } from '@/lib/session';
import { useIcon } from '@/lib/theme';

/**
 * Call detail: the call card while it waits for the owner's OK, a live status
 * with elapsed time while it rings and talks, then the summary, what was agreed, and the
 * transcript. Everything the other side said is shown as plain text.
 */
export default function CallScreen() {
  return (
    <RequirePaired>
      <CallDetail />
    </RequirePaired>
  );
}

function CallDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useCall(id);
  const body = (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-10">
      <View className="flex-row items-center justify-between">
        <Text className="text-[13px] text-muted">Phone call</Text>
        <View className="flex-row items-center gap-1">
          <DeleteJobButton kind="call" id={id} />
          <Pressable
            onPress={() => router.back()}
            hitSlop={12}
            accessibilityLabel="Close"
            className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
          >
            <X size={18} color="#A3A3A3" />
          </Pressable>
        </View>
      </View>
      {q.data ? <Detail call={q.data.call} approval={q.data.approval} /> : null}
      {q.isLoading ? <Loading /> : null}
      {q.isError ? <Text className="text-[15px] text-danger">Couldn't load this call.</Text> : null}
    </ScrollView>
  );
  if (Platform.OS !== 'web') return <View className="flex-1 bg-canvas">{body}</View>;
  return (
    <View className="flex-1 flex-row">
      <Pressable
        onPress={() => router.back()}
        className="flex-1 bg-black/40"
        accessibilityLabel="Close"
      />
      <View className="w-full max-w-[600px] border-l border-line bg-canvas shadow-2xl">{body}</View>
    </View>
  );
}

function useElapsed(from: number | null, live: boolean): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  if (!from) return '';
  const s = Math.max(0, Math.round((now - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The chip that says how it ended, in words. */
function outcomeWords(c: Call): { word: string; tone: 'good' | 'bad' | 'needs' } | null {
  if (c.status === 'failed') return { word: "Didn't go through", tone: 'bad' };
  if (c.status === 'uncertain') return { word: 'May have run', tone: 'needs' };
  if (c.status !== 'done') return null;
  switch (c.agreed?.kind) {
    case 'time':
      return {
        word:
          c.agreed.facts.result === 'delivery_scheduled'
            ? 'Delivery booked'
            : c.agreed.facts.result === 'callback_promised'
              ? 'They will call back'
              : 'Booked',
        tone: 'good',
      };
    case 'unclear_time':
      return { word: 'Time to confirm', tone: 'needs' };
    case 'refund':
      return { word: 'Refund agreed', tone: 'good' };
    case 'no_answer':
      return { word: 'No answer', tone: 'bad' };
    case 'refused':
      return { word: 'They said no', tone: 'bad' };
    default:
      return { word: 'Done', tone: 'good' };
  }
}

const TONE_DOT = { good: 'bg-primary', bad: 'bg-danger', needs: 'bg-orange' } as const;

function Detail({
  call: c,
  approval,
}: {
  call: Call;
  approval: Parameters<typeof ApprovalCard>[0]['approval'] | null;
}) {
  const icon = useIcon();
  const live = callIsLive(c);
  const elapsed = useElapsed(c.startedAt, live);
  const ended = outcomeWords(c);
  const again = useCallAgain();
  const canCallAgain =
    c.status === 'failed' ||
    c.status === 'not_placed' ||
    (c.status === 'done' && (c.agreed?.kind === 'no_answer' || c.agreed?.kind === 'refused'));
  const initials = c.business
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-tile border border-line bg-surface">
          <Text className="font-sans-semibold text-[16px] text-ink">{initials || '?'}</Text>
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[22px] leading-7 text-ink">{c.business}</Text>
          <Text className="text-[13px] text-muted">{c.toNumber}</Text>
        </View>
      </View>

      {live || !ended ? (
        <View
          className={cn(
            'flex-row items-center gap-3 rounded-tile px-4 py-3',
            live ? 'bg-primary' : 'bg-surface',
          )}
        >
          {live ? <View className="h-2.5 w-2.5 rounded-full bg-white" /> : null}
          <Text
            className={cn(
              'flex-1 font-sans-medium text-[15px]',
              live ? 'text-primary-ink' : 'text-ink',
            )}
          >
            {CALL_STATUS[c.status]}
          </Text>
          {live && elapsed ? (
            <Text className="font-sans-medium text-[15px] text-primary-ink">{elapsed}</Text>
          ) : null}
        </View>
      ) : (
        <View className="flex-row flex-wrap items-center gap-2">
          <View className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5">
            <View className={cn('h-2 w-2 rounded-full', TONE_DOT[ended.tone])} />
            <Text className="font-sans-medium text-[13px] text-ink">{ended.word}</Text>
          </View>
          {c.durationSecs ? (
            <Text className="text-[13px] text-muted">
              {Math.floor(c.durationSecs / 60)}:{String(c.durationSecs % 60).padStart(2, '0')} long
            </Text>
          ) : null}
        </View>
      )}

      <Agreed c={c} />

      {approval && approval.status === 'pending' ? <ApprovalCard approval={approval} /> : null}
      {c.followUps?.length ? (
        <View className="gap-2">
          {c.followUps.map((a) => (
            <InlineApproval key={a} id={a} />
          ))}
        </View>
      ) : null}

      {c.error && c.status !== 'done' ? (
        <View className="gap-1 rounded-tile border border-line bg-surface p-4">
          <View className="flex-row items-center gap-2">
            <CircleAlert size={15} color={icon.orange} />
            <Text className="font-sans-medium text-[14px] text-ink">What happened</Text>
          </View>
          <Text className="text-[14px] leading-5 text-ink">{c.error}</Text>
        </View>
      ) : null}

      {canCallAgain ? (
        <View className="gap-1.5">
          <Pressable
            onPress={() =>
              again.mutate(c.id, {
                onSuccess: (r) =>
                  router.replace({ pathname: '/call/[id]', params: { id: r.call.id } }),
              })
            }
            accessibilityRole="button"
            className="flex-row items-center gap-2 self-start rounded-xl bg-primary px-4 py-2.5 active:opacity-80"
          >
            <Phone size={15} color={icon.onPrimary} />
            <Text className="font-sans-medium text-[14px] text-primary-ink">
              {again.isPending ? 'Drafting…' : 'Call again'}
            </Text>
          </Pressable>
          {again.isError ? (
            <Text className="text-[13px] text-danger">Couldn't draft the call. Try again.</Text>
          ) : (
            <Text className="text-[12px] text-muted">
              A new call card: it rings only after your OK.
            </Text>
          )}
        </View>
      ) : null}

      {c.summary ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">Summary</Text>
          <View className="rounded-tile bg-surface p-4">
            <Text className="text-[15px] leading-6 text-ink">{c.summary}</Text>
          </View>
        </View>
      ) : null}

      <Listen c={c} />

      <View className="gap-3">
        <Row label="Goal">
          <Text className="text-[14px] leading-5 text-ink">{c.goal}</Text>
        </Row>
        <Row label="May agree to">
          <Text className="text-[14px] leading-5 text-ink">{c.mayAgree}</Text>
        </Row>
        {c.caseId ? (
          <Row label="Case">
            <Pressable
              onPress={() =>
                router.push({ pathname: '/case/[id]', params: { id: c.caseId as string } })
              }
            >
              <Text className="text-[14px] text-primary">Open the money-back case</Text>
            </Pressable>
          </Row>
        ) : null}
      </View>
    </View>
  );
}

/** What was agreed, in words: when (never an ISO date), where, the reference, what to bring. */
function Agreed({ c }: { c: Call }) {
  const a = c.agreed;
  if (!a || c.status !== 'done') return null;
  const f = a.facts;
  const rows: [string, string][] = [];
  if (a.kind === 'time' && a.start) rows.push(['When', humanWhen(a.start, a.end ?? null)]);
  if (a.kind === 'unclear_time' && f.saidAs) rows.push(['They said', `"${f.saidAs}"`]);
  if (a.kind === 'refund') {
    if (f.refundAmount) rows.push(['Refund', f.refundAmount]);
    if (f.refundTimeline) rows.push(['Arrives', f.refundTimeline]);
  }
  if (f.location) rows.push(['Where', f.location]);
  if (f.reference) rows.push(['Reference', f.reference]);
  if (f.ownerAction) rows.push(['You need to', f.ownerAction]);
  if (f.contactName) rows.push(['Spoke to', f.contactName]);
  if (f.contactEmail) rows.push(['Email', f.contactEmail]);
  if (!rows.length) return null;
  return (
    <View className="gap-2.5 rounded-tile border border-line bg-surface p-4">
      <Text className="font-sans-medium text-[13px] text-muted">
        {a.kind === 'unclear_time' ? 'Agreed, but the time needs you' : 'Agreed on the call'}
      </Text>
      {rows.map(([label, value]) => (
        <Row key={label} label={label}>
          <Text selectable className="text-[15px] leading-[22px] text-ink">
            {value}
          </Text>
        </Row>
      ))}
    </View>
  );
}

const mmss = (secs: number) =>
  `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
const SPEEDS = [1, 1.5, 2] as const;

/** The recording and the transcript together: a tap on a line plays from it. */
function Listen({ c }: { c: Call }) {
  const { source, failed, retry } = useRecordingSource(c.id, c.recording === 'saved');
  const lines = c.transcript ?? [];
  if (failed)
    return (
      <View className="gap-3">
        <View className="flex-row items-center gap-3 rounded-tile border border-line bg-surface p-4">
          <Text className="flex-1 text-[14px] text-ink">Couldn't load the recording.</Text>
          <Pressable
            onPress={retry}
            accessibilityRole="button"
            className="rounded-lg bg-tab-card px-3 py-1.5 active:opacity-70"
          >
            <Text className="font-sans-medium text-[13px] text-ink">Try again</Text>
          </Pressable>
        </View>
        <Transcript c={c} onSeek={null} at={null} />
      </View>
    );
  if (!source && !lines.length) {
    return c.status === 'done' && c.recording === 'pending' ? (
      <Text className="text-[13px] text-muted">The recording is on its way.</Text>
    ) : null;
  }
  return source ? (
    <WithPlayer c={c} source={source} />
  ) : (
    <Transcript c={c} onSeek={null} at={null} />
  );
}

function WithPlayer({
  c,
  source,
}: {
  c: Call;
  source: { uri: string; headers?: Record<string, string> };
}) {
  const icon = useIcon();
  const player = useAudioPlayer(source);
  const status = useAudioPlayerStatus(player);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [width, setWidth] = useState(0);
  const duration = status.duration || c.durationSecs || 0;
  const at = status.currentTime || 0;
  const seek = (secs: number, play = false) => {
    void player.seekTo(Math.max(0, Math.min(secs, duration || secs)));
    if (play) player.play();
  };
  return (
    <View className="gap-3">
      <View className="gap-3 rounded-tile border border-line bg-surface p-4">
        <View className="flex-row items-center gap-3">
          <Pressable
            onPress={() => (status.playing ? player.pause() : player.play())}
            accessibilityRole="button"
            accessibilityLabel={status.playing ? 'Pause the recording' : 'Play the recording'}
            className="h-11 w-11 items-center justify-center rounded-full bg-primary active:opacity-80"
          >
            {status.playing ? (
              <Pause size={18} color={icon.onPrimary} />
            ) : (
              <Play size={18} color={icon.onPrimary} />
            )}
          </Pressable>
          <View className="flex-1 gap-1.5">
            <Text className="font-sans-medium text-[14px] text-ink">The call's recording</Text>
            <Text className="text-[12px] text-muted">
              {status.isLoaded
                ? `${mmss(at)} / ${duration ? mmss(duration) : '–:––'}`
                : 'Loading the recording…'}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
              setSpeed(next);
              player.setPlaybackRate(next);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Playback speed ${speed} times`}
            className="rounded-lg bg-tab-card px-2.5 py-1.5 active:opacity-70"
          >
            <Text className="font-sans-medium text-[13px] text-ink">{speed}×</Text>
          </Pressable>
        </View>
        <Pressable
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          onPress={(e) => width && duration && seek((e.nativeEvent.locationX / width) * duration)}
          accessibilityRole="adjustable"
          accessibilityLabel="Recording position"
          className="h-5 justify-center"
        >
          <View className="h-1.5 overflow-hidden rounded-full bg-tab-card">
            <View
              className="h-1.5 rounded-full bg-primary"
              style={{ width: `${duration ? Math.min(100, (at / duration) * 100) : 0}%` }}
            />
          </View>
        </Pressable>
      </View>
      <Transcript c={c} onSeek={(s) => seek(s, true)} at={status.playing ? at : null} />
    </View>
  );
}

function Transcript({
  c,
  onSeek,
  at,
}: {
  c: Call;
  onSeek: ((secs: number) => void) | null;
  at: number | null;
}) {
  const lines = c.transcript ?? [];
  const pdf = useExportPdf('calls', c.id);
  if (!lines.length) return null;
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 font-sans-medium text-[13px] text-muted">
          Transcript{onSeek ? ' · tap a line to play from it' : ''}
        </Text>
        <Pressable
          onPress={() => pdf.mutate()}
          accessibilityRole="button"
          className="rounded-lg px-1 py-1 active:opacity-70"
        >
          <Text className="text-[13px] text-primary">
            {pdf.isPending ? 'Preparing…' : 'Download PDF'}
          </Text>
        </Pressable>
      </View>
      <View className="gap-2">
        {lines.map((t, i) => {
          const next = lines[i + 1]?.at;
          const speaking =
            at !== null && t.at !== undefined && at >= t.at && (next === undefined || at < next);
          return (
            <Pressable
              key={`${t.at ?? ''}-${t.role}-${t.message.slice(0, 24)}`}
              disabled={!onSeek || t.at === undefined}
              onPress={() => t.at !== undefined && onSeek?.(t.at)}
              className={cn(
                'max-w-[88%] rounded-card px-4 py-2.5',
                t.role === 'agent' ? 'self-end bg-primary/10' : 'self-start bg-surface',
                speaking && 'border border-primary',
                onSeek && 'active:opacity-80 web:hover:opacity-90',
              )}
            >
              <Text className="text-[11px] text-muted">
                {t.role === 'agent' ? 'Rusuban' : c.business}
                {t.at !== undefined ? ` · ${mmss(t.at)}` : ''}
              </Text>
              <Text selectable className="text-[14px] leading-5 text-ink">
                {t.message}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-3">
      <Text className="w-[96px] pt-0.5 text-[13px] capitalize text-muted">{label}</Text>
      <View className="flex-1">{children}</View>
    </View>
  );
}
