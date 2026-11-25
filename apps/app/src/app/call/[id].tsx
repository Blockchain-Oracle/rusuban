import { router, useLocalSearchParams } from 'expo-router';
import { Phone, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { CALL_STATUS, type Call, callIsLive, useCall } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { RequirePaired } from '@/lib/session';

/**
 * Call detail (surfaces §5, C7): the call card while it waits for the owner's OK, a live status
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
        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          accessibilityLabel="Close"
          className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
        >
          <X size={18} color="#A3A3A3" />
        </Pressable>
      </View>
      {q.data ? <Detail call={q.data.call} approval={q.data.approval} /> : null}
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

const outcomeValue = (v: unknown) =>
  v && typeof v === 'object' && 'value' in (v as object) ? (v as { value: unknown }).value : v;

function Detail({
  call: c,
  approval,
}: {
  call: Call;
  approval: Parameters<typeof ApprovalCard>[0]['approval'] | null;
}) {
  const live = callIsLive(c);
  const elapsed = useElapsed(c.startedAt, live);
  const outcome = Object.entries(c.outcome ?? {}).filter(([, v]) => {
    const x = outcomeValue(v);
    return x !== null && x !== undefined && x !== '';
  });

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-tile bg-primary/10">
          <Phone size={22} color="#097BFF" />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[22px] leading-7 text-ink">{c.business}</Text>
          <Text className="text-[13px] text-muted">{c.toNumber}</Text>
        </View>
        <LogoTile slug="elevenlabs" name="ElevenLabs" size={32} />
      </View>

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
        ) : c.durationSecs ? (
          <Text className="text-[14px] text-muted">
            {Math.floor(c.durationSecs / 60)}:{String(c.durationSecs % 60).padStart(2, '0')}
          </Text>
        ) : null}
      </View>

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
        {c.error ? (
          <Row label="What happened">
            <Text className="text-[14px] leading-5 text-danger">{c.error}</Text>
          </Row>
        ) : null}
      </View>

      {approval && approval.status === 'pending' ? <ApprovalCard approval={approval} /> : null}

      {c.summary ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">Summary</Text>
          <View className="rounded-tile bg-surface p-4">
            <Text className="text-[15px] leading-6 text-ink">{c.summary}</Text>
          </View>
        </View>
      ) : null}

      {outcome.length ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">Outcome</Text>
          <View className="gap-2 rounded-tile bg-surface p-4">
            {outcome.map(([k, v]) => (
              <Row key={k} label={k.replace(/_/g, ' ')}>
                <Text className="text-[14px] leading-5 text-ink">{String(outcomeValue(v))}</Text>
              </Row>
            ))}
          </View>
        </View>
      ) : null}

      {c.transcript?.length ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">Transcript</Text>
          <View className="gap-2">
            {c.transcript.map((t) => (
              <View
                key={`${t.at ?? ''}-${t.role}-${t.message.slice(0, 24)}`}
                className={cn(
                  'max-w-[88%] rounded-card px-4 py-2.5',
                  t.role === 'agent' ? 'self-end bg-primary/10' : 'self-start bg-surface',
                )}
              >
                <Text className="text-[11px] text-muted">
                  {t.role === 'agent' ? 'Rusuban' : c.business}
                </Text>
                <Text selectable className="text-[14px] leading-5 text-ink">
                  {t.message}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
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
