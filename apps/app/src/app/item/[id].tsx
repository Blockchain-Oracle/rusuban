import { openURL } from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowDownToLine, Check, ExternalLink, EyeOff, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { StepIcon, useItemStep } from '@/components/item-row';
import { LogoTile } from '@/components/logo-tile';
import { MeetingPrep } from '@/components/meeting-prep';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import {
  type Item,
  jevVerdict,
  SOURCE_LOGO,
  summaryOf,
  useItem,
  useItemAction,
  useMoveItem,
} from '@/lib/items';
import { RequirePaired } from '@/lib/session';

/**
 * Item detail: a slide-over on web, a form sheet on native.
 * Source and time, the title, property rows (from, received, Jev's verdict, urgency, why), the
 * message as plain text, then the actions — including "This can wait" to correct the triage.
 */
export default function ItemDetailScreen() {
  return (
    <RequirePaired>
      <ItemDetail />
    </RequirePaired>
  );
}

/** Back where you came from; opened straight from a notification, Home. */
const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

function ItemDetail() {
  // `done=1` comes from a notification's Done button: mark it done once, then show it.
  const { id, done } = useLocalSearchParams<{ id: string; done?: string }>();
  const q = useItem(id);
  const act = useItemAction();
  const fired = useRef(false);
  useEffect(() => {
    if (done !== '1' || fired.current || !q.data) return;
    fired.current = true;
    if (q.data.status !== 'done') act.mutate({ ids: [q.data.id], action: 'done' });
  }, [done, q.data, act]);
  const body = (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-10">
      <View className="flex-row items-center justify-between">
        {q.data ? (
          <View className="flex-row items-center gap-2">
            <LogoTile
              slug={SOURCE_LOGO[q.data.source].slug}
              name={SOURCE_LOGO[q.data.source].name}
              size={28}
            />
            <Text className="text-[13px] text-muted">
              {SOURCE_LOGO[q.data.source].name} · {timeAgo(q.data.occurredAt)}
            </Text>
          </View>
        ) : (
          <View />
        )}
        <View className="flex-row items-center gap-2">
          {q.data && q.data.status !== 'done' ? (
            <Pressable
              onPress={() => act.mutate({ ids: [q.data.id], action: 'done' }, { onSuccess: close })}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear: mark it done"
              className="h-9 flex-row items-center gap-1.5 rounded-xl border border-line px-3 active:bg-tab-card web:hover:border-success web:hover:bg-success/10"
            >
              <Check size={15} color="#2BB673" strokeWidth={2.4} />
              <Text className="text-[13px] text-ink">Clear</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={close}
            hitSlop={12}
            accessibilityLabel="Close"
            className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
          >
            <X size={18} color="#A3A3A3" />
          </Pressable>
        </View>
      </View>
      {done === '1' && q.data ? (
        <View className="flex-row items-center gap-2 rounded-tile bg-success/10 px-3 py-2.5">
          <Check size={15} color="#2BB673" strokeWidth={2.4} />
          <Text className="text-[14px] text-ink">Marked done.</Text>
        </View>
      ) : null}
      {q.data ? <Detail item={q.data} /> : null}
      {q.isError ? (
        q.error instanceof ApiError && q.error.status === 404 ? (
          <View className="gap-2">
            <Text className="font-sans-medium text-[17px] text-ink">This item is gone</Text>
            <Text className="text-[15px] leading-6 text-muted">
              Items are deleted when their account is disconnected. The activity line stays as a
              record.
            </Text>
            <Pressable onPress={() => router.replace('/you/apps')} hitSlop={8}>
              <Text className="text-[15px] font-sans-medium text-primary">Open Apps →</Text>
            </Pressable>
          </View>
        ) : (
          <Text className="text-[15px] text-danger">Couldn't load this item.</Text>
        )
      ) : null}
    </ScrollView>
  );
  if (Platform.OS !== 'web') return <View className="flex-1 bg-canvas">{body}</View>;
  return (
    <View className="flex-1 flex-row">
      <Pressable onPress={close} className="flex-1 bg-black/40" accessibilityLabel="Close" />
      <View className="w-full max-w-[560px] border-l border-line bg-canvas shadow-2xl">{body}</View>
    </View>
  );
}

const BUCKET_CHIP: Record<Item['bucket'], { label: string; className: string }> = {
  needs_you: { label: 'Needs you', className: 'bg-orange/15' },
  can_wait: { label: 'Can wait', className: 'bg-cyan/15' },
  ignore: { label: 'Ignore', className: 'bg-tab-card' },
  pending: { label: 'Triaging…', className: 'bg-tab-card' },
};

function Detail({ item }: { item: Item }) {
  const act = useItemAction();
  const move = useMoveItem();
  const jev = jevVerdict(item);
  const d = item.detail as {
    text?: string;
    to?: string | null;
    attachments?: number;
    start?: string;
    end?: string | null;
    attendees?: string[];
    description?: string;
  };
  const done = (a: Parameters<typeof act.mutate>[0]) => act.mutate(a, { onSuccess: close });
  const { suggestion, run } = useItemStep([item]);
  const summary = summaryOf(item);
  const waiting = Boolean((item.detail as { waiting?: boolean }).waiting);
  const chip = waiting
    ? { label: 'Waiting on them', className: 'bg-tab-card' }
    : BUCKET_CHIP[item.bucket];
  // Plain-text mail often carries runs of blank lines; keep at most one empty line between.
  const text = (item.source === 'calendar' ? d.description : (d.text ?? item.preview))
    ?.replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');

  return (
    <View className="gap-5">
      <Text className="font-sans-medium text-[24px] leading-8 text-ink">{item.title}</Text>

      {/* What it says, and the one thing to do about it. */}
      <View className="gap-3 rounded-card border border-line bg-surface p-4">
        {summary ? (
          <View className="gap-1">
            <Text className="text-[12px] uppercase tracking-[1px] text-muted">Summary</Text>
            <Text className="text-[15px] leading-6 text-ink">{summary}</Text>
          </View>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
          <Pressable
            onPress={() => run()}
            accessibilityRole="button"
            className="flex-row items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 active:opacity-80 web:hover:bg-primary/90"
          >
            <StepIcon s={suggestion} size={14} />
            <Text className="font-sans-medium text-[14px] text-primary-ink">
              {suggestion.label}
            </Text>
          </Pressable>
          {suggestion.kind !== 'snooze' ? (
            <Pressable
              onPress={() => done({ ids: [item.id], action: 'snooze', hours: 24 })}
              accessibilityRole="button"
              hitSlop={6}
            >
              <Text className="text-[13px] text-muted">Remind me tomorrow</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View className="gap-3">
        {item.sender ? (
          <Row label={item.source === 'calendar' ? 'Organizer' : waiting ? 'To' : 'From'}>
            <Text className="text-[14px] text-ink" numberOfLines={1}>
              {item.sender}
              {item.senderAddress && item.senderAddress !== item.sender ? (
                <Text className="text-muted"> · {item.senderAddress}</Text>
              ) : null}
            </Text>
          </Row>
        ) : null}
        <Row label={item.source === 'calendar' ? 'When' : waiting ? 'You wrote' : 'Received'}>
          <Text className="text-[14px] text-ink">
            {new Date(d.start ?? item.occurredAt).toLocaleString(undefined, {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
        </Row>
        <Row label="Status">
          <View className="flex-row flex-wrap items-center gap-2">
            <View className={`rounded-md px-2 py-0.5 ${chip.className}`}>
              <Text className="font-sans-medium text-[12px] text-ink">{chip.label}</Text>
            </View>
            {jev.urgency ? (
              <View className="rounded-md bg-tab-card px-2 py-0.5">
                <Text className="text-[12px] text-ink">{jev.urgency}</Text>
              </View>
            ) : null}
          </View>
        </Row>
        <Row label="Triage">
          <Text className="text-[14px] text-ink">
            {jev.rule
              ? `Code rule: ${jev.rule}`
              : jev.confidence !== null
                ? `Jev · ${Math.round(jev.confidence * 100)}% sure${jev.kind ? `: ${jev.kind}` : ''}`
                : 'Waiting for Jev'}
          </Text>
        </Row>
        {item.why ? (
          <Row label="Why">
            <Text className="text-[14px] leading-5 text-ink">{item.why}</Text>
          </Row>
        ) : null}
        {d.attachments ? (
          <Row label="Attachments">
            <Text className="text-[14px] text-ink">
              {d.attachments} file{d.attachments === 1 ? '' : 's'}
            </Text>
          </Row>
        ) : null}
        {d.attendees?.length ? (
          <Row label="People">
            <Text className="text-[14px] text-ink" numberOfLines={2}>
              {d.attendees.join(', ')}
            </Text>
          </Row>
        ) : null}
      </View>

      {item.source === 'calendar' ? <MeetingPrep event={item} /> : null}

      <View className="flex-row flex-wrap gap-2">
        {item.url ? (
          <Action
            icon={ExternalLink}
            label={`Open in ${SOURCE_LOGO[item.source].name}`}
            onPress={() => void openURL(item.url as string)}
          />
        ) : null}
        {item.bucket === 'needs_you' ? (
          <Action
            icon={ArrowDownToLine}
            label="This can wait"
            onPress={() => move.mutate({ id: item.id, bucket: 'can_wait' }, { onSuccess: close })}
          />
        ) : null}
        {item.status !== 'hidden' ? (
          <Action
            icon={EyeOff}
            label="Hide for 30 days"
            onPress={() => act.mutate({ ids: [item.id], action: 'hide' }, { onSuccess: close })}
          />
        ) : null}
      </View>
      {text ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">
            {item.source === 'calendar' ? 'Description' : 'Message'}
          </Text>
          <View className="rounded-tile bg-surface p-4">
            {/* Third-party text: always plain text, never markup or links. */}
            <Text selectable className="text-[14px] leading-6 text-ink">
              {text.trim()}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-3">
      <Text className="w-[96px] pt-0.5 text-[13px] text-muted">{label}</Text>
      <View className="flex-1">{children}</View>
    </View>
  );
}

function Action({
  icon: Icon,
  label,
  onPress,
}: {
  icon: typeof Check;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center gap-1.5 rounded-xl bg-tab-card px-3.5 py-2.5 active:opacity-70"
    >
      <Icon size={14} color="#A3A3A3" />
      <Text className="text-[14px] text-muted">{label}</Text>
    </Pressable>
  );
}
