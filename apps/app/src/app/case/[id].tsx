import { openURL } from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { Check, PenLine, Phone, RotateCcw, X } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { DeleteJobButton } from '@/components/delete-job';
import { LogoTile } from '@/components/logo-tile';
import { MerchantMark } from '@/components/merchant-mark';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { CALL_STATUS, useCaseCall } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import {
  type Case,
  type CaseEvent,
  caseAmount,
  KIND_LABEL,
  money,
  STAGE_LABEL,
  useCase,
  useCaseAction,
} from '@/lib/money';
import { RequirePaired } from '@/lib/session';

/**
 * Case detail: a slide-over on web, a form sheet on native. The
 * drafted claim is the live approval card itself (approve, edit or deny right here); the timeline
 * runs found → drafted → sent → chased → replied → resolved.
 */
export default function CaseScreen() {
  return (
    <RequirePaired>
      <CaseDetail />
    </RequirePaired>
  );
}

function CaseDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useCase(id);
  const body = (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-10">
      <View className="flex-row items-center justify-between">
        <Text className="text-[13px] text-muted">Money back</Text>
        <View className="flex-row items-center gap-1">
          <DeleteJobButton kind="case" id={id} />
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
      {q.data ? (
        <Detail
          c={q.data.case}
          timeline={q.data.timeline}
          approval={q.data.approval}
          calls={q.data.calls}
        />
      ) : null}
      {q.isLoading ? <Loading /> : null}
      {q.isError ? <Text className="text-[15px] text-danger">Couldn't load this case.</Text> : null}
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

const day = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function Detail({
  c,
  timeline,
  approval,
  calls,
}: {
  c: Case;
  timeline: CaseEvent[];
  approval: Parameters<typeof ApprovalCard>[0]['approval'] | null;
  calls: { id: string; status: string; createdAt: number; summary: string | null }[];
}) {
  const act = useCaseAction();
  const call = useCaseCall();
  const [calling, setCalling] = useState(false);
  const [number, setNumber] = useState('');
  const [resolving, setResolving] = useState(false);
  const [amount, setAmount] = useState('');
  const amountText = caseAmount(c);
  const open = !['resolved', 'dismissed'].includes(c.stage);
  const email = timeline.find((e) => e.kind === 'found')?.detail.email;

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <MerchantMark name={c.merchant} domain={c.merchantDomain} size={48} />
        <View className="flex-1">
          <Text className="font-sans-medium text-[22px] leading-7 text-ink">{c.merchant}</Text>
          <Text className="text-[13px] text-muted">{KIND_LABEL[c.kind]}</Text>
        </View>
      </View>

      <View className="gap-1">
        <Text className="font-sans-semibold text-[36px] leading-[42px] text-ink">
          {c.stage === 'resolved' && c.recoveredMinor !== null && c.currency
            ? money(c.recoveredMinor, c.currency)
            : (amountText ?? 'Amount unknown')}
        </Text>
        <Text className="text-[15px] leading-6 text-muted">{c.summary}</Text>
      </View>

      <View className="gap-3">
        <Row label="Status">
          <View className="self-start rounded-md bg-tab-card px-2 py-0.5">
            <Text className="font-sans-medium text-[12px] text-ink">{STAGE_LABEL[c.stage]}</Text>
          </View>
        </Row>
        <Row label="Found">
          <Text className="text-[14px] text-ink">{day(c.createdAt)}</Text>
        </Row>
        {c.deadline ? (
          <Row label="Deadline">
            <Text className="text-[14px] text-ink">{c.deadline}</Text>
          </Row>
        ) : null}
        {c.nextChaseAt && c.stage === 'sent' ? (
          <Row label="Next check">
            <Text className="text-[14px] leading-5 text-ink">
              {day(c.nextChaseAt)} · Rusuban drafts a follow-up if they haven't answered
            </Text>
          </Row>
        ) : null}
        {c.boxFolderId ? (
          <Row label="Evidence">
            <Pressable
              onPress={() => void openURL(`https://app.box.com/folder/${c.boxFolderId}`)}
              className="flex-row items-center gap-2 self-start active:opacity-70"
            >
              <LogoTile slug="box" name="Box" size={22} />
              <Text className="text-[14px] text-primary">Open the case folder in Box</Text>
            </Pressable>
          </Row>
        ) : null}
      </View>

      {approval ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">
            {c.stage === 'sent' ? 'Follow-up, waiting for your OK' : 'Claim, waiting for your OK'}
          </Text>
          {/* The case follows an edited card on its own (it refetches), so stay here. */}
          <ApprovalCard approval={approval} onReplaced={() => undefined} />
        </View>
      ) : null}

      <View className="flex-row flex-wrap gap-2">
        {open && !approval && c.replyable && c.stage !== 'replied' ? (
          <Action
            primary
            icon={PenLine}
            label={c.stage === 'sent' ? 'Draft a follow-up' : 'Draft a claim'}
            busy={act.isPending}
            onPress={() => act.mutate({ id: c.id, action: 'draft' })}
          />
        ) : null}
        {open ? (
          <Action icon={Phone} label="Call them" onPress={() => setCalling((v) => !v)} />
        ) : null}
        {open ? (
          <Action icon={Check} label="Mark resolved" onPress={() => setResolving((v) => !v)} />
        ) : (
          <Action
            icon={RotateCcw}
            label="Reopen"
            onPress={() => act.mutate({ id: c.id, action: 'reopen' })}
          />
        )}
        {open ? (
          <Action
            icon={X}
            label="Not a case"
            onPress={() => act.mutate({ id: c.id, action: 'dismiss' })}
          />
        ) : null}
      </View>
      {act.isError ? (
        <Text className="text-[13px] text-danger">
          {act.error instanceof ApiError && act.error.code === 'currency_mismatch'
            ? `Enter it in ${c.currency}, the case's currency.`
            : act.error instanceof ApiError && act.error.code === 'bad_amount'
              ? 'Enter an amount with its currency, like $18.'
              : "That didn't work. Try again."}
        </Text>
      ) : null}

      {calling && open ? (
        <View className="gap-3 rounded-tile border border-line bg-surface p-4">
          <Text className="text-[14px] leading-5 text-ink">
            Rusuban calls {c.merchant} as an AI assistant for you, asks for this, and reports back.
            You approve the call card first.
          </Text>
          <View className="flex-row items-center gap-2">
            <TextInput
              value={number}
              onChangeText={setNumber}
              placeholder="Their number, e.g. +2348012345678"
              placeholderTextColor="#A3A3A3"
              keyboardType="phone-pad"
              className="flex-1 rounded-xl border border-line px-3 py-2.5 font-sans text-[16px] text-ink"
            />
            <Pressable
              disabled={call.isPending || number.trim().length < 7}
              onPress={() =>
                call.mutate(
                  { caseId: c.id, to: number },
                  {
                    onSuccess: (r) => {
                      setCalling(false);
                      router.push({ pathname: '/call/[id]', params: { id: r.call.id } });
                    },
                  },
                )
              }
              className="rounded-xl bg-primary px-4 py-2.5 active:opacity-80"
            >
              <Text className="font-sans-medium text-[14px] text-primary-ink">
                {call.isPending ? 'Preparing…' : 'Prepare the call'}
              </Text>
            </Pressable>
          </View>
          {call.isError ? (
            <Text className="text-[13px] text-danger">
              {call.error instanceof ApiError && call.error.code === 'bad_request'
                ? 'Use the international form, starting with + and the country code.'
                : call.error instanceof ApiError && call.error.code === 'no_outbound_number'
                  ? 'No phone number that can call out is set up in ElevenLabs.'
                  : "Couldn't prepare the call. Try again."}
            </Text>
          ) : null}
        </View>
      ) : null}

      {calls.length ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">Calls</Text>
          {calls.map((k) => (
            <Pressable
              key={k.id}
              onPress={() => router.push({ pathname: '/call/[id]', params: { id: k.id } })}
              className="flex-row items-center gap-3 rounded-tile bg-surface p-3 active:opacity-70"
            >
              <Phone size={16} color="#097BFF" />
              <Text className="flex-1 text-[14px] text-ink" numberOfLines={1}>
                {k.summary ?? CALL_STATUS[k.status as keyof typeof CALL_STATUS] ?? k.status}
              </Text>
              <Text className="text-[12px] text-muted">{timeAgo(k.createdAt)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {resolving && open ? (
        <View className="gap-3 rounded-tile border border-line bg-surface p-4">
          <Text className="text-[14px] text-ink">How much came back? (leave empty if none)</Text>
          <View className="flex-row items-center gap-2">
            <TextInput
              value={amount}
              onChangeText={setAmount}
              placeholder={c.currency ? (amountText ?? 'e.g. 18') : 'e.g. $18 or 18 EUR'}
              placeholderTextColor="#A3A3A3"
              // Unknown currency: the full keyboard, so a symbol or code can be typed.
              keyboardType={c.currency ? 'decimal-pad' : 'default'}
              className="flex-1 rounded-xl border border-line px-3 py-2.5 font-sans text-[16px] text-ink"
            />
            <Pressable
              onPress={() =>
                act.mutate(
                  { id: c.id, action: 'resolve', amount },
                  { onSuccess: () => setResolving(false) },
                )
              }
              className="rounded-xl bg-primary px-4 py-2.5 active:opacity-80"
            >
              <Text className="font-sans-medium text-[14px] text-primary-ink">Resolve</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View className="gap-2">
        <Text className="font-sans-medium text-[13px] text-muted">Timeline</Text>
        <View className="gap-0 rounded-tile bg-surface p-4">
          {timeline.map((e, n) => (
            <View key={e.id} className="flex-row gap-3">
              <View className="items-center">
                <View
                  className={cn(
                    'mt-1.5 h-2.5 w-2.5 rounded-full',
                    e.kind === 'resolved'
                      ? 'bg-[#2BB673]'
                      : e.kind === 'note'
                        ? 'bg-muted'
                        : 'bg-primary',
                  )}
                />
                {n < timeline.length - 1 ? <View className="w-px flex-1 bg-line" /> : null}
              </View>
              <View className="flex-1 pb-4">
                <Text className="text-[14px] leading-5 text-ink">{e.title}</Text>
                <Text className="text-[12px] text-muted">{timeAgo(e.at)}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      {email?.text ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">The email</Text>
          <View className="gap-2 rounded-tile bg-surface p-4">
            <Text className="text-[13px] text-muted" numberOfLines={1}>
              {email.from} · {email.subject}
            </Text>
            {/* Merchant text: always plain text. */}
            <Text selectable className="text-[14px] leading-6 text-ink" numberOfLines={30}>
              {email.text
                .replace(/[ \t]+\n/g, '\n')
                .replace(/\n{3,}/g, '\n\n')
                .trim()}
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
  primary,
  busy,
}: {
  icon: typeof Check;
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      className={cn(
        'flex-row items-center gap-1.5 rounded-xl px-3.5 py-2.5 active:opacity-70',
        primary ? 'bg-primary' : 'bg-tab-card',
      )}
    >
      <Icon size={14} color={primary ? '#FFFFFF' : '#A3A3A3'} />
      <Text
        className={cn('text-[14px]', primary ? 'font-sans-medium text-primary-ink' : 'text-muted')}
      >
        {busy ? 'Drafting…' : label}
      </Text>
    </Pressable>
  );
}
