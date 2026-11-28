import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CornerDownLeft,
  Globe,
  X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Image, Modal, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { BrandLogo } from '@/components/brand-logo';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { brandFromDomain } from '@/lib/brands';
import { cn } from '@/lib/cn';
import { clockTime } from '@/lib/format';
import { money } from '@/lib/money';
import { RequirePaired } from '@/lib/session';
import { useIcon } from '@/lib/theme';
import {
  ERRAND_STATUS,
  type Errand,
  type ErrandReason,
  errandIsLive,
  useErrand,
  useErrandControl,
  useErrandDelete,
  useErrandInput,
  useErrandRetry,
  useErrandShot,
  useLiveFrames,
} from '@/lib/web';

/**
 * A web errand: the plan card until it's approved, then the browser live —
 * watch it work, take over to tap and type yourself (and pay, when shopping), hand it back, or
 * stop it. Step notes and page text are plain text.
 */
/** Errands that have ended can be deleted. */
const ENDED: string[] = ['done', 'stopped', 'failed', 'not_started'];

export default function ErrandScreen() {
  return (
    <RequirePaired>
      <ErrandDetail />
    </RequirePaired>
  );
}

function ErrandDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useErrand(id);
  const body = (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-10">
      <View className="flex-row items-center justify-between">
        <Text className="text-[13px] text-muted">
          {q.data?.errand.plan.readOnly ? 'Looking at a site' : 'Web errand'}
        </Text>
        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          accessibilityLabel="Close"
          className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
        >
          <X size={18} color="#A3A3A3" />
        </Pressable>
      </View>
      {q.data ? (
        <Detail
          e={q.data.errand}
          approval={q.data.approval}
          reason={q.data.reason}
          endsAt={q.data.endsAt}
        />
      ) : null}
      {q.isLoading ? <Loading /> : null}
      {q.isError ? (
        <Text className="text-[15px] text-danger">Couldn't load this errand.</Text>
      ) : null}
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
      <View className="w-full max-w-[760px] border-l border-line bg-canvas shadow-2xl">{body}</View>
    </View>
  );
}

function Detail({
  e,
  approval,
  reason,
  endsAt,
}: {
  e: Errand;
  approval: Parameters<typeof ApprovalCard>[0]['approval'] | null;
  reason: ErrandReason | null;
  endsAt: number | null;
}) {
  const control = useErrandControl();
  const remove = useErrandDelete();
  const retry = useErrandRetry();
  const live = errandIsLive(e);
  const driving = e.status === 'owner_driving' || e.status === 'needs_you';
  const ended = ENDED.includes(e.status);
  const budget =
    e.plan.budgetMinor !== null && e.plan.currency
      ? money(e.plan.budgetMinor, e.plan.currency)
      : null;
  const site = e.plan.domains[0] ?? hostOf(e.plan.startUrl);
  // An unfinished run can always be run again, unless the owner refused its plan.
  const canRetry = ended && e.status !== 'done' && (reason ? reason.fix === 'retry' : true);

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <BrandLogo brand={brandFromDomain(site)} size={44} />
        <View className="flex-1">
          <Text className="font-sans-medium text-[20px] leading-6 text-ink">{e.plan.goal}</Text>
          <Text className="text-[13px] text-muted">
            {e.plan.domains.join(', ')}
            {budget ? ` · budget ${budget}` : ''}
          </Text>
        </View>
      </View>

      {ended ? (
        <Outcome e={e} reason={reason} />
      ) : (
        <View
          className={cn(
            'flex-row items-center gap-3 rounded-tile px-4 py-3',
            e.status === 'needs_you' || e.status === 'waiting_card'
              ? 'bg-orange/15'
              : live
                ? 'bg-primary'
                : 'bg-surface',
          )}
        >
          {e.status === 'running' ? <View className="h-2.5 w-2.5 rounded-full bg-white" /> : null}
          <Text
            className={cn(
              'flex-1 font-sans-medium text-[15px]',
              e.status === 'running' || e.status === 'owner_driving'
                ? 'text-primary-ink'
                : 'text-ink',
            )}
          >
            {waitingWords(e) ?? ERRAND_STATUS[e.status]}
          </Text>
          {live && endsAt ? (
            <Countdown
              endsAt={endsAt}
              light={e.status === 'running' || e.status === 'owner_driving'}
            />
          ) : null}
        </View>
      )}

      {e.plan.readOnly && !ended ? (
        <Text className="text-[13px] leading-5 text-muted">
          Read-only: it opens pages, follows links and uses the site's own search, but never signs
          in, fills a form, books, buys or submits. You can take over to sign in yourself.
        </Text>
      ) : null}

      {approval && approval.status === 'pending' ? <ApprovalCard approval={approval} /> : null}

      {live ? <LiveView id={e.id} driving={driving} /> : null}

      {live ? (
        <View className="flex-row flex-wrap gap-2">
          {e.status === 'running' || e.status === 'waiting_card' || e.status === 'needs_you' ? (
            <Control
              label="Take over"
              primary
              onPress={() => control.mutate({ id: e.id, action: 'takeover' })}
            />
          ) : null}
          {driving ? (
            <Control
              label="Hand back"
              onPress={() => control.mutate({ id: e.id, action: 'handback' })}
            />
          ) : null}
          {driving && e.plan.shopping ? (
            <Control
              label="I paid"
              primary
              onPress={() => control.mutate({ id: e.id, action: 'paid' })}
            />
          ) : null}
          <Control label="Stop" onPress={() => control.mutate({ id: e.id, action: 'stop' })} />
        </View>
      ) : e.status === 'awaiting_ok' ? (
        <Control label="Cancel" onPress={() => control.mutate({ id: e.id, action: 'stop' })} />
      ) : ended ? (
        <View className="gap-2">
          <View className="flex-row flex-wrap items-center gap-2">
            {canRetry ? (
              <Control
                label={retry.isPending ? 'Starting…' : (reason?.fixLabel ?? 'Try again')}
                primary
                onPress={() =>
                  retry.mutate(e.id, {
                    onSuccess: (r) => {
                      if (r.errandId) router.replace(`/errand/${r.errandId}`);
                    },
                  })
                }
              />
            ) : null}
            <Control
              label={remove.isPending ? 'Deleting…' : 'Delete'}
              onPress={() =>
                remove.mutate(e.id, {
                  onSuccess: () => (router.canGoBack() ? router.back() : router.replace('/jobs')),
                })
              }
            />
          </View>
          {retry.isError ? (
            <Text className="text-[13px] text-danger">Couldn't start it again. Try once more.</Text>
          ) : null}
          {remove.isError ? (
            <Text className="text-[13px] text-danger">Couldn't delete it. Try again.</Text>
          ) : null}
          {canRetry && !e.plan.readOnly ? (
            <Text className="text-[12px] leading-[17px] text-muted">
              Trying again drafts a new plan for you to approve, in the same chat.
            </Text>
          ) : null}
        </View>
      ) : null}

      {e.steps.length ? <Steps e={e} /> : null}
    </View>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** What a live errand is waiting on you for, in words (the agent's own ask when it wrote one). */
function waitingWords(e: Errand): string | null {
  switch (e.waitingOn) {
    case 'card':
      return 'Waiting for your OK on a button';
    case 'signin':
      return 'Waiting for you to sign in: take over, sign in, then hand it back';
    case 'human_check':
      return "Waiting for you to show you're human: take over, then hand it back";
    case 'pay':
    case 'budget':
    case 'steps':
    case 'owner':
      return e.result;
    default:
      return null;
  }
}

/** The result, or why it stopped: the same words as its note in the thread. */
function Outcome({ e, reason }: { e: Errand; reason: ErrandReason | null }) {
  const icon = useIcon();
  if (e.status === 'done')
    return (
      <View className="gap-2 rounded-tile bg-surface p-4">
        <View className="flex-row items-center gap-2">
          <CheckCircle2 size={16} color={icon.primary} />
          <Text className="font-sans-medium text-[14px] text-ink">Done</Text>
        </View>
        {e.result ? <Text className="text-[15px] leading-6 text-ink">{e.result}</Text> : null}
      </View>
    );
  return (
    <View className="gap-1.5 rounded-tile border border-line bg-surface p-4">
      <View className="flex-row items-center gap-2">
        <CircleAlert size={16} color={icon.orange} />
        <Text className="font-sans-medium text-[14px] text-ink">
          {e.status === 'not_started' ? "Didn't start" : "Couldn't finish"}
        </Text>
      </View>
      <Text className="text-[15px] leading-6 text-ink">
        {reason?.text ??
          (e.status === 'stopped' ? 'You stopped it' : 'It stopped before finishing')}
        .
      </Text>
      {/* The reason is the explanation; what it last said only helps when there is none. */}
      {e.result && !reason && e.status !== 'not_started' ? (
        <Text className="text-[13px] leading-5 text-muted">Last thing it said: {e.result}</Text>
      ) : null}
    </View>
  );
}

/** "1:40 left": the time before Browserbase closes the browser, while it waits or works. */
function Countdown({ endsAt, light }: { endsAt: number; light: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, endsAt - now);
  const m = Math.floor(left / 60_000);
  const sec = Math.floor((left % 60_000) / 1000);
  return (
    <Text
      className={cn('font-sans-medium text-[13px]', light ? 'text-primary-ink' : 'text-muted')}
      accessibilityLabel={`${m} minutes ${sec} seconds before the browser closes`}
    >
      {m}:{String(sec).padStart(2, '0')} left
    </Text>
  );
}

/** The receipt: every step in order, each with the page it was on when there's a picture. */
function Steps({ e }: { e: Errand }) {
  const [open, setOpen] = useState<number | null>(null);
  const shots = e.steps.map((s) => s.shot).filter((n): n is number => n !== undefined);
  return (
    <View className="gap-2">
      <Text className="font-sans-medium text-[13px] text-muted">What it did</Text>
      <View className="rounded-tile bg-surface p-2">
        {e.steps.map((s, i) => (
          <View
            key={`${s.at}-${s.text.slice(0, 32)}`}
            className={cn('flex-row gap-3 px-2 py-2.5', i > 0 && 'border-t border-line')}
          >
            <View className="h-6 w-6 items-center justify-center rounded-full bg-tab-card">
              <Text className="font-sans-medium text-[11px] text-muted">{i + 1}</Text>
            </View>
            <View className="flex-1 gap-0.5">
              <Text className="text-[14px] leading-5 text-ink">{s.text}</Text>
              <Text className="text-[12px] text-muted">
                {s.url ? `${hostOf(s.url)} · ` : ''}
                {clockTime(s.at)}
              </Text>
            </View>
            {s.shot !== undefined ? (
              <Thumb errandId={e.id} n={s.shot} onPress={() => setOpen(s.shot ?? null)} />
            ) : null}
          </View>
        ))}
      </View>
      {open !== null ? (
        <ShotViewer
          errandId={e.id}
          shots={shots}
          at={open}
          onMove={setOpen}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </View>
  );
}

function Thumb({ errandId, n, onPress }: { errandId: string; n: number; onPress: () => void }) {
  const q = useErrandShot(errandId, n);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="imagebutton"
      accessibilityLabel={`Open the picture of step ${n}`}
      className="h-[60px] w-[96px] overflow-hidden rounded-lg border border-line bg-tab-card active:opacity-80 web:hover:opacity-90"
    >
      {q.data ? (
        <Image
          source={{ uri: `data:image/jpeg;base64,${q.data.data}` }}
          style={{ width: 96, height: 60 }}
          resizeMode="cover"
        />
      ) : null}
    </Pressable>
  );
}

/** One page picture, full size, with the steps before and after it. */
function ShotViewer({
  errandId,
  shots,
  at,
  onMove,
  onClose,
}: {
  errandId: string;
  shots: number[];
  at: number;
  onMove: (n: number) => void;
  onClose: () => void;
}) {
  const icon = useIcon();
  const q = useErrandShot(errandId, at);
  const i = shots.indexOf(at);
  const prev = i > 0 ? shots[i - 1] : undefined;
  const next = i >= 0 && i < shots.length - 1 ? shots[i + 1] : undefined;
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-black/80 p-4">
        <View className="w-full max-w-[900px] gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-[13px] text-white/80" numberOfLines={1}>
              {q.data?.url ? hostOf(q.data.url) : ''} · picture {i + 1} of {shots.length}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityLabel="Close the picture"
              className="h-9 w-9 items-center justify-center rounded-xl bg-white/15"
            >
              <X size={18} color="#FFFFFF" />
            </Pressable>
          </View>
          <View className="overflow-hidden rounded-tile bg-black">
            {q.data ? (
              <Image
                source={{ uri: `data:image/jpeg;base64,${q.data.data}` }}
                style={{ width: '100%', aspectRatio: 16 / 10 }}
                resizeMode="contain"
                accessibilityLabel="The page at this step"
              />
            ) : (
              <View style={{ width: '100%', aspectRatio: 16 / 10 }} />
            )}
          </View>
          <View className="flex-row justify-between">
            <Pressable
              disabled={prev === undefined}
              onPress={() => prev !== undefined && onMove(prev)}
              accessibilityLabel="Previous picture"
              className={cn(
                'flex-row items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2',
                prev === undefined && 'opacity-30',
              )}
            >
              <ChevronLeft size={16} color={icon.onPrimary} />
              <Text className="text-[13px] text-white">Before</Text>
            </Pressable>
            <Pressable
              disabled={next === undefined}
              onPress={() => next !== undefined && onMove(next)}
              accessibilityLabel="Next picture"
              className={cn(
                'flex-row items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2',
                next === undefined && 'opacity-30',
              )}
            >
              <Text className="text-[13px] text-white">After</Text>
              <ChevronRight size={16} color={icon.onPrimary} />
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** The browser, live. Driving: tap on the page to click, type below, scroll, go back. */
function LiveView({ id, driving }: { id: string; driving: boolean }) {
  const { frame, fresh } = useLiveFrames(id, true);
  const canDrive = driving && fresh;
  const input = useErrandInput(id);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [text, setText] = useState('');
  if (!frame) {
    return (
      <View className="aspect-[16/10] items-center justify-center gap-2 rounded-tile border border-line bg-surface">
        <Globe size={22} color="#A3A3A3" />
        <Text className="text-[14px] text-muted">Opening the browser…</Text>
      </View>
    );
  }
  return (
    <View className="gap-2">
      <Text className="text-[12px] text-muted" numberOfLines={1}>
        {fresh ? frame.url : 'Reconnecting to the browser…'}
      </Text>
      <Pressable
        disabled={!canDrive}
        onLayout={(ev) => setBox(ev.nativeEvent.layout)}
        onPress={(ev) => {
          if (!box.width) return;
          input.mutate({
            type: 'click',
            x: ev.nativeEvent.locationX,
            y: ev.nativeEvent.locationY,
            frameWidth: box.width,
            frameHeight: box.height,
          });
        }}
        className={cn(
          'overflow-hidden rounded-tile border',
          driving ? 'border-primary' : 'border-line',
        )}
      >
        <Image
          source={{ uri: `data:image/jpeg;base64,${frame.data}` }}
          style={{ width: '100%', aspectRatio: frame.width / frame.height }}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityLabel="Live view of the errand's browser"
        />
      </Pressable>
      {canDrive ? (
        <View className="gap-2">
          <View className="flex-row items-center gap-2">
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder="Type into the page"
              placeholderTextColor="#A3A3A3"
              className="flex-1 rounded-xl border border-line bg-surface px-3 py-2.5 font-sans text-[15px] text-ink"
            />
            <Pressable
              disabled={!text}
              onPress={() => {
                input.mutate({ type: 'text', text });
                setText('');
              }}
              className="rounded-xl bg-primary px-3.5 py-2.5 active:opacity-80"
            >
              <Text className="font-sans-medium text-[14px] text-primary-ink">Type</Text>
            </Pressable>
          </View>
          <View className="flex-row gap-2">
            <Tool
              icon={CornerDownLeft}
              label="Enter"
              onPress={() => input.mutate({ type: 'key', key: 'Enter' })}
            />
            <Tool
              icon={ChevronUp}
              label="Up"
              onPress={() => input.mutate({ type: 'scroll', dy: -500 })}
            />
            <Tool
              icon={ChevronDown}
              label="Down"
              onPress={() => input.mutate({ type: 'scroll', dy: 500 })}
            />
            <Tool icon={ArrowLeft} label="Back" onPress={() => input.mutate({ type: 'back' })} />
          </View>
          <Text className="text-[12px] text-muted">
            Tap the page to click. What you type goes straight to the page; Rusuban doesn't keep it.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Tool({
  icon: Icon,
  label,
  onPress,
}: {
  icon: typeof X;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      className="flex-row items-center gap-1.5 rounded-xl bg-tab-card px-3 py-2 active:opacity-70"
    >
      <Icon size={14} color="#A3A3A3" />
      <Text className="text-[13px] text-muted">{label}</Text>
    </Pressable>
  );
}

function Control({
  label,
  onPress,
  primary,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      className={cn(
        'rounded-xl px-4 py-2.5 active:opacity-80',
        primary ? 'bg-primary' : 'bg-tab-card',
      )}
    >
      <Text
        className={cn('font-sans-medium text-[14px]', primary ? 'text-primary-ink' : 'text-ink')}
      >
        {label}
      </Text>
    </Pressable>
  );
}
