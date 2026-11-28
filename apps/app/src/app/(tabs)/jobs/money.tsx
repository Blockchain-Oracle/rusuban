import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { ChevronRight, MessageSquare, Plug, RefreshCw } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { CaseRow } from '@/components/case-row';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { GradientFill } from '@/components/gradient-fill';
import { LogoTile } from '@/components/logo-tile';
import { MerchantMark } from '@/components/merchant-mark';
import { Text } from '@/components/ui/text';
import { Loading, Page, Pill } from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import {
  CLAIM_KINDS,
  type ComingCharge,
  headline,
  KIND_LABEL,
  money,
  OWED_KINDS,
  type Payment,
  type Subscription,
  useCases,
  useMoney,
  usePayments,
  useScan,
} from '@/lib/money';

/**
 * Money: what is owed back to you, what is about to charge you, what keeps charging, and every
 * payment Rusuban found in your mail. Owed and coming never mix: a price rise is a charge, not
 * money owed.
 */
export default function MoneyScreen() {
  const m = useMoney().data;
  const cases = useCases('open').data?.items;
  const pay = usePayments();
  const scan = useScan();
  const scanning = Boolean(m?.scanning || pay.data?.scanning || scan.isPending);

  const owed = (cases ?? []).filter((c) => OWED_KINDS.includes(c.kind));
  const coming = m?.coming ?? [];
  const subs = pay.data?.subscriptions ?? [];
  const rows = pay.data?.items ?? [];
  const paidThisMonth = pay.data?.paidThisMonth ?? {};
  const noGmail = pay.data?.gmail === false;
  const claims = (cases ?? []).filter((c) => CLAIM_KINDS.includes(c.kind));
  const owedTotal = m ? headline(m.open) : null;
  const paid = headline(paidThisMonth);
  const lastChecked = pay.data?.lastScanAt ?? m?.lastScanAt ?? null;
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);

  return (
    <Page
      muted="Money,"
      title="owed, coming and paid"
      backTo="/jobs"
      backLabel="Work"
      width={980}
      right={
        noGmail ? (
          <Pill
            label="Connect Gmail"
            icon={Plug}
            tone="primary"
            onPress={() => setConnecting({ slug: 'gmail', name: 'Gmail' })}
          />
        ) : (
          <Pill
            label={scanning ? 'Scanning…' : 'Scan my inbox'}
            icon={RefreshCw}
            disabled={scanning}
            onPress={() => scan.mutate()}
          />
        )
      }
    >
      <View className="flex-row flex-wrap gap-3">
        <View className="min-w-[200px] flex-1 overflow-hidden rounded-card">
          <GradientFill from="#FC9C06" to="#FDC93A" />
          <View className="gap-1 p-4">
            <Text className="text-[13px] text-night/70">Owed to you</Text>
            <Text className="font-sans-semibold text-[30px] leading-9 text-night">
              {owedTotal && owed.length ? owedTotal.main : '—'}
            </Text>
            <Text className="text-[13px] text-night/70">
              {owed.length
                ? `${owed.length} case${owed.length === 1 ? '' : 's'}${owedTotal?.more.length ? ` · + ${owedTotal.more.join(' + ')}` : ''}`
                : 'Nothing owed right now'}
            </Text>
          </View>
        </View>
        <Tile
          label="Charges coming"
          value={coming.length ? String(coming.length) : '0'}
          line={coming[0] ? `Next: ${coming[0].merchant}` : 'No price rises or trials'}
        />
        <Tile
          label="Paid this month"
          value={Object.keys(paidThisMonth).length ? paid.main : '—'}
          line={
            paid.more.length
              ? `+ ${paid.more.join(' + ')}`
              : `${subs.length} subscription${subs.length === 1 ? '' : 's'}`
          }
        />
      </View>
      {!noGmail ? <SmartActions /> : null}
      {noGmail ? (
        <Pressable
          onPress={() => router.push({ pathname: '/you/apps', params: { q: 'gmail' } })}
          accessibilityRole="link"
          className="gap-1 rounded-card border border-orange/40 bg-orange/10 p-4 active:opacity-80"
        >
          <Text className="font-sans-medium text-[15px] text-ink">
            Connect Gmail to see your money
          </Text>
          <Text className="text-[14px] leading-5 text-muted">
            Payments, subscriptions and money owed are read from your receipts. Connect Gmail under
            You → Apps (one tap) and the first scan starts on its own.
          </Text>
        </Pressable>
      ) : null}
      {pay.isError ? (
        <Text className="px-1 text-[14px] text-danger">
          Payments didn’t load. Try again in a moment.
        </Text>
      ) : null}
      {lastChecked ? (
        <Text className="-mt-2 px-1 text-[12px] text-muted">
          From your Gmail · last checked {timeAgo(lastChecked)}
        </Text>
      ) : null}

      <Section
        title="Owed back"
        note="Refunds and double charges Rusuban is getting back for you, then delays or warranties you could claim."
      >
        {cases === undefined ? <Loading /> : null}
        {owed.map((c) => (
          <CaseRow key={c.id} c={c} />
        ))}
        {cases && !owed.length ? <Empty text="Nothing owed right now." /> : null}
        {claims.length ? (
          <Text className="px-3 pb-1 pt-3 text-[12px] uppercase tracking-[1.2px] text-muted">
            Claims you could make
          </Text>
        ) : null}
        {claims.map((c) => (
          <CaseRow key={c.id} c={c} />
        ))}
      </Section>

      <Section title="Charges coming" note="Price rises and trials about to turn into a charge.">
        {coming.map((c) => (
          <ComingRow key={c.id} c={c} />
        ))}
        {m && !coming.length ? <Empty text="No price rises or trials about to bill." /> : null}
      </Section>

      <Section title="Subscriptions" note="What keeps charging you, from receipts that repeat.">
        {pay.isLoading ? <Loading /> : null}
        {subs.map((s) => (
          <SubRow key={`${s.merchant}-${s.currency}`} s={s} />
        ))}
        {pay.data && !subs.length ? (
          <Empty text={scanning ? 'Reading your receipts…' : 'No repeating charges found yet.'} />
        ) : null}
      </Section>

      <Section
        title="Payments"
        note="Every receipt, charge, failed payment and refund in your mail."
      >
        {pay.isLoading ? <Loading /> : null}
        <PaymentList rows={rows} />
        {pay.data && !rows.length ? (
          <Empty
            text={
              scanning
                ? 'Reading your receipts from the last 90 days…'
                : 'No payments found yet. Scan my inbox looks through 90 days of Gmail.'
            }
          />
        ) : null}
      </Section>
      <ConnectSheet target={connecting} onClose={() => setConnecting(null)} />
    </Page>
  );
}

function Tile({ label, value, line }: { label: string; value: string; line: string }) {
  return (
    <View className="min-w-[160px] flex-1 gap-1 rounded-card border border-line bg-surface p-4">
      <Text className="text-[13px] text-muted">{label}</Text>
      <Text className="font-sans-semibold text-[30px] leading-9 text-ink">{value}</Text>
      <Text className="text-[13px] text-muted" numberOfLines={1}>
        {line}
      </Text>
    </View>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="gap-0.5 px-3 pb-1 pt-2">
        <Text className="font-sans-medium text-[15px] text-ink">{title}</Text>
        <Text className="text-[13px] text-muted">{note}</Text>
      </View>
      {children}
    </View>
  );
}

const Empty = ({ text }: { text: string }) => (
  <Text className="px-3 py-4 text-[14px] leading-5 text-muted">{text}</Text>
);

function ComingRow({ c }: { c: ComingCharge }) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/case/[id]', params: { id: c.id } })}
      className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:bg-tab-card web:hover:bg-nav-hover"
      accessibilityRole="link"
    >
      <MerchantMark name={c.merchant} domain={c.merchantDomain} size={40} />
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {c.merchant}
          </Text>
          <Text className="text-[12px] text-muted">{KIND_LABEL[c.kind]}</Text>
        </View>
        <Text className="text-[14px] text-muted" numberOfLines={1}>
          {c.summary}
        </Text>
        <Text className="font-sans-medium text-[13px] text-primary" numberOfLines={1}>
          {c.deadline
            ? `Cancel before ${c.deadline}, or set a reminder`
            : 'Cancel it or set a reminder'}
        </Text>
      </View>
      <View className="items-end gap-1">
        <Text className="font-sans-medium text-[15px] text-ink">
          {c.amountMinor !== null && c.currency ? money(c.amountMinor, c.currency) : '—'}
        </Text>
        {c.deadline ? (
          <View className="rounded-md bg-orange/15 px-2 py-0.5">
            <Text className="text-[11px] text-ink" numberOfLines={1}>
              by {c.deadline}
            </Text>
          </View>
        ) : null}
      </View>
      <ChevronRight size={16} color="#A3A3A3" />
    </Pressable>
  );
}

const PER: Record<string, string> = { week: 'week', month: 'month', year: 'year' };
const day = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function SubRow({ s }: { s: Subscription }) {
  const upcoming = s.nextAt !== null && s.nextAt >= Date.now();
  return (
    <View className="flex-row items-center gap-3 rounded-tile px-3 py-3">
      <MerchantMark name={s.merchant} domain={s.merchantDomain} size={40} />
      <View className="flex-1 gap-0.5">
        <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
          {s.merchant}
          {s.product ? <Text className="text-[14px] text-muted"> · {s.product}</Text> : null}
        </Text>
        <Text className="text-[13px] text-muted" numberOfLines={1}>
          {upcoming && s.nextAt
            ? `Next charge ${day(s.nextAt)}`
            : s.lastPaidAt
              ? `Last paid ${day(s.lastPaidAt)}`
              : 'Renews'}
          {s.payments > 1 ? ` · ${s.payments} charges seen` : ''}
        </Text>
      </View>
      <Text className="font-sans-medium text-[15px] text-ink">
        {money(s.amountMinor, s.currency)}
        {s.period ? <Text className="text-[13px] text-muted"> / {PER[s.period]}</Text> : null}
      </Text>
    </View>
  );
}

const STATUS: Record<Payment['status'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: 'bg-success/15' },
  failed: { label: 'Failed', cls: 'bg-danger/15' },
  refunded: { label: 'Refunded', cls: 'bg-cyan/15' },
  upcoming: { label: 'Upcoming', cls: 'bg-orange/15' },
};

/** Payments by month, newest first. */
function PaymentList({ rows }: { rows: Payment[] }) {
  const months = useMemo(() => {
    const out: { key: string; label: string; rows: Payment[] }[] = [];
    for (const p of rows) {
      const d = new Date(p.occurredAt);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      let g = out.at(-1);
      if (g?.key !== key) {
        g = {
          key,
          label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
          rows: [],
        };
        out.push(g);
      }
      g.rows.push(p);
    }
    return out;
  }, [rows]);
  return (
    <>
      {months.map((g) => (
        <View key={g.key}>
          <Text className="px-3 pb-1 pt-3 text-[12px] uppercase tracking-[1.2px] text-muted">
            {g.label}
          </Text>
          {g.rows.map((p) => (
            <PaymentRow key={p.id} p={p} />
          ))}
        </View>
      ))}
    </>
  );
}

function PaymentRow({ p }: { p: Payment }) {
  const s = STATUS[p.status];
  return (
    <View className="flex-row items-center gap-3 rounded-tile px-3 py-2.5">
      <MerchantMark name={p.merchant} domain={p.merchantDomain} size={36} />
      <View className="flex-1 gap-0.5">
        <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
          {p.merchant}
          {p.product ? <Text className="text-[14px] text-muted"> · {p.product}</Text> : null}
        </Text>
        <Text className="text-[13px] text-muted" numberOfLines={1}>
          {day(p.occurredAt)}
          {p.cardLast4 ? ` · •••• ${p.cardLast4}` : ''}
          {p.sources.length > 1 ? ` · ${p.sources.length} emails` : ''}
        </Text>
      </View>
      <View className="items-end gap-1">
        <Text
          className={cn(
            'font-sans-medium text-[15px]',
            p.status === 'failed' ? 'text-muted line-through' : 'text-ink',
          )}
        >
          {p.status === 'refunded' ? '+' : ''}
          {money(p.amountMinor, p.currency)}
        </Text>
        <View className={cn('rounded-md px-2 py-0.5', s.cls)}>
          <Text className="text-[11px] text-ink">
            {p.status === 'failed' && p.paidLaterBy ? 'Failed, paid later' : s.label}
          </Text>
        </View>
      </View>
    </View>
  );
}

/** What an assistant would offer next with this page, each starting a chat that ends in cards. */
const SMART: { key: string; label: string; logo: { slug: string; name: string } | null }[] = [
  {
    key: 'money_sheet',
    label: 'Make a spreadsheet in my Drive',
    logo: { slug: 'google-drive', name: 'Google Drive' },
  },
  {
    key: 'money_reminders',
    label: 'Remind me before each charge',
    logo: { slug: 'google-calendar', name: 'Google Calendar' },
  },
  { key: 'money_review', label: 'What could I cancel?', logo: null },
];

function SmartActions() {
  return (
    <View className="flex-row flex-wrap gap-2">
      {SMART.map((a) => (
        <Pressable
          key={a.key}
          onPress={() =>
            router.push({ pathname: '/chat/[id]', params: { id: randomUUID(), starter: a.key } })
          }
          accessibilityRole="button"
          className="flex-row items-center gap-2 rounded-full border border-line bg-surface py-1.5 pl-1.5 pr-3.5 active:bg-tab-card web:hover:bg-nav-hover"
        >
          {a.logo ? (
            <LogoTile slug={a.logo.slug} name={a.logo.name} size={24} />
          ) : (
            <View className="h-6 w-6 items-center justify-center rounded-full bg-primary/10">
              <MessageSquare size={13} color="#097BFF" />
            </View>
          )}
          <Text className="font-sans-medium text-[13px] text-ink">{a.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
