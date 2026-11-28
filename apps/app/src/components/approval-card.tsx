import * as Clipboard from 'expo-clipboard';
import { Link, router } from 'expo-router';
import {
  CalendarDays,
  Check,
  Copy,
  Mail,
  PenLine,
  Phone,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import {
  type Approval,
  EDITABLE,
  STATUS_LABEL,
  useDecide,
  useEditApproval,
  useEmailCode,
  useUndo,
  verbOf,
} from '@/lib/approvals';
import { cn } from '@/lib/cn';
import { readableValue } from '@/lib/format';

/**
 * An approval card: the action in plain words, the fields exactly as they
 * will be sent (never JSON), "Because you said …", an honest undo line, and the decision buttons.
 * The same record renders inline in chat (compact) and as the detail sheet/panel (full).
 */

const ICON: Record<string, typeof Mail> = { email: Mail, calendar: CalendarDays, call: Phone };
/** The app a card acts in, shown by its own logo (Gmail, not a generic envelope). */
const KIND_APP: Record<string, { slug: string; name: string }> = {
  'email.send': { slug: 'gmail', name: 'Gmail' },
  'email.reply': { slug: 'gmail', name: 'Gmail' },
  'email.draft': { slug: 'gmail', name: 'Gmail' },
  'agentmail.reply': { slug: 'agentmail', name: 'AgentMail' },
  'calendar.create': { slug: 'google-calendar', name: 'Google Calendar' },
  'calendar.move': { slug: 'google-calendar', name: 'Google Calendar' },
  'calendar.decline': { slug: 'google-calendar', name: 'Google Calendar' },
  'calendar.delete': { slug: 'google-calendar', name: 'Google Calendar' },
  'code.pr': { slug: 'github', name: 'GitHub' },
};
const LONG_FIELDS = new Set(['Message', 'Description', 'Opens with', 'Goal']);
/** In a compact card only these may be cut short; terms (goal, limits, numbers) never are. */
const TRUNCATE = new Set(['Message', 'Description']);
/** Past this a message is folded in a chat card (about a screen of text); one tap shows it all. */
const CUT_AT = 1_400;
const FOLDED_LINES = 18;

function useCountdown(until: number | null): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until || until < Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

export function ApprovalCard({
  approval: a,
  compact = false,
  onReplaced,
}: {
  approval: Approval;
  compact?: boolean;
  /** Where the edited card opens; by default its own detail page. */
  onReplaced?: (id: string) => void;
}) {
  const decide = useDecide();
  const undo = useUndo();
  const editCard = useEditApproval();
  const editable = EDITABLE.filter((e) => typeof a.action?.[e.key] === 'string');
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const save = () => {
    if (!draft) return;
    editCard.mutate(
      { id: a.id, args: draft },
      {
        onSuccess: (r) => {
          setDraft(null);
          const next = r.approval?.id;
          if (next) (onReplaced ?? ((id: string) => router.push(`/approval/${id}`)))(next);
        },
      },
    );
  };
  const Icon = ICON[a.kind.split('.')[0] ?? ''] ?? ShieldCheck;
  const windowEnds =
    a.status === 'approved' && a.decidedAt ? a.decidedAt + a.preview.undoWindowMs : null;
  const secondsLeft = useCountdown(windowEnds);
  const canUndoAfter = a.status === 'done' && a.undo && !(a.undo as { undone?: boolean }).undone;
  // Every field shows, even in chat. If a long text had to be cut, approving happens on the full
  // card: nobody approves what they couldn't read.
  const fields = a.preview.fields;
  const [unfolded, setUnfolded] = useState(false);
  const folds = (f: { label: string; value: string }) =>
    compact && !unfolded && TRUNCATE.has(f.label) && f.value.length > CUT_AT;
  const cut = fields.some(folds);
  const shape = shapeOf(a, fields);

  return (
    <View className="gap-4 rounded-card border border-line bg-surface p-4">
      <View className="flex-row items-center gap-3">
        {KIND_APP[a.kind] ? (
          <LogoTile
            slug={KIND_APP[a.kind]?.slug ?? ''}
            name={KIND_APP[a.kind]?.name ?? ''}
            size={36}
          />
        ) : a.kind === 'linked.action' && typeof a.action?.app === 'string' ? (
          <LogoTile
            slug={a.action.app}
            name={String(a.action.appName ?? a.action.app)}
            uri={typeof a.action.logo === 'string' ? a.action.logo : null}
            size={36}
          />
        ) : (
          <View className="h-9 w-9 items-center justify-center rounded-tile bg-primary/10">
            <Icon size={18} color="#097BFF" />
          </View>
        )}
        <Text className="flex-1 text-[15px] leading-5 text-muted">
          Rusuban wants to{' '}
          <Text className="font-sans-medium text-[15px] text-ink">{verbOf(a)}</Text>
        </Text>
        {compact ? (
          <Link href={`/approval/${a.id}`} className="text-[13px] text-primary">
            Open
          </Link>
        ) : null}
      </View>

      <View className="gap-3">
        {shape.headline ? (
          <View className="gap-1">
            <Text selectable className="font-sans-semibold text-[17px] leading-6 text-ink">
              {shape.headline}
            </Text>
            {shape.when ? (
              <Text className="text-[15px] leading-5 text-ink">{shape.when}</Text>
            ) : null}
            {shape.length ? <Text className="text-[13px] text-muted">{shape.length}</Text> : null}
          </View>
        ) : null}
        {shape.to.length ? (
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text className="mr-1 text-[13px] text-muted">To</Text>
            {shape.to.map((r) => (
              <View
                key={r}
                className="flex-row items-center gap-1.5 rounded-full bg-tab-card py-1 pl-1 pr-2.5"
              >
                <View className="h-5 w-5 items-center justify-center rounded-full bg-primary/15">
                  <Text className="font-sans-medium text-[11px] text-primary">
                    {r.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <Text selectable className="text-[13px] text-ink">
                  {r}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {shape.rest.map((f) => (
          <View
            key={f.label}
            className={cn(LONG_FIELDS.has(f.label) ? 'gap-1.5' : 'flex-row gap-3')}
          >
            {LONG_FIELDS.has(f.label) ? (
              <View className="flex-row items-center justify-between">
                <Text className="text-[13px] text-muted">{f.label}</Text>
                <CopyText text={f.value} />
              </View>
            ) : (
              <Text className="w-20 text-[13px] text-muted">{f.label}</Text>
            )}
            <Text
              selectable
              numberOfLines={folds(f) ? FOLDED_LINES : undefined}
              className={cn(
                'flex-1 text-[15px] text-ink',
                LONG_FIELDS.has(f.label)
                  ? 'rounded-tile bg-tab-card px-4 py-3 leading-6'
                  : 'leading-5',
              )}
            >
              {LONG_FIELDS.has(f.label) ? f.value : readableValue(f.value)}
            </Text>
            {folds(f) ? (
              <Pressable onPress={() => setUnfolded(true)} hitSlop={8} className="self-start">
                <Text className="font-sans-medium text-[13px] text-primary">
                  Show the whole {f.label.toLowerCase()}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>

      {a.basis && !compact ? (
        <View className="gap-1 border-l-2 border-primary/40 pl-3">
          <Text className="text-[12px] uppercase tracking-wide text-muted">Because you said</Text>
          <Text className="text-[14px] italic leading-5 text-ink">“{a.basis}”</Text>
        </View>
      ) : null}

      {a.preview.reasons.length && a.status === 'pending' ? (
        <Text className="text-[13px] leading-5 text-muted">{a.preview.reasons.join(' ')}</Text>
      ) : null}

      {decide.isError && a.status === 'pending' ? (
        <Text className="text-[13px] leading-5 text-danger">
          {decide.error instanceof ApiError && decide.error.code === 'expired'
            ? 'This card expired, so nothing was done.'
            : decide.error instanceof ApiError && decide.error.code === 'not_pending'
              ? 'This card was already decided elsewhere.'
              : "That didn't reach your agent. Check your connection and try again."}
        </Text>
      ) : null}

      {draft ? (
        <View className="gap-3">
          {editable.map((e) => (
            <View key={e.key} className="gap-1.5">
              <Text className="text-[13px] text-muted">{e.label}</Text>
              <TextInput
                value={draft[e.key] ?? ''}
                onChangeText={(v) => setDraft({ ...draft, [e.key]: v })}
                multiline={e.long}
                className={cn(
                  'rounded-tile border border-line bg-canvas px-3 py-2.5 font-sans text-[15px] leading-5 text-ink',
                  e.long && 'min-h-[140px]',
                )}
                style={e.long ? { textAlignVertical: 'top' } : undefined}
              />
            </View>
          ))}
          {editCard.isError ? (
            <Text className="text-[13px] text-danger">
              Couldn't save the edit. The thread may have changed; try again.
            </Text>
          ) : null}
          <View className="flex-row gap-2">
            <Button className="flex-1" disabled={editCard.isPending} onPress={save}>
              <Text>{editCard.isPending ? 'Saving…' : 'Save as a new card'}</Text>
            </Button>
            <Button variant="outline" onPress={() => setDraft(null)}>
              <Text>Cancel</Text>
            </Button>
          </View>
        </View>
      ) : a.status === 'pending' ? (
        <>
          <Text className="text-[13px] text-muted">
            {a.preview.undoWindowMs > 0
              ? `After you approve, you have ${a.preview.undoWindowMs / 1000} s to undo.`
              : (a.preview.irreversible ?? 'You can undo this afterwards.')}
          </Text>
          <View className="flex-row gap-2">
            {cut ? (
              <Button className="flex-1" onPress={() => router.push(`/approval/${a.id}`)}>
                <Text>Review and approve</Text>
              </Button>
            ) : (
              <Button
                className="flex-1"
                disabled={decide.isPending}
                onPress={() => decide.mutate({ id: a.id, decision: 'once' })}
              >
                <Text>{VERB[a.kind]?.yes ?? 'Approve'}</Text>
              </Button>
            )}
            {editable.length && !compact ? (
              <Button
                variant="outline"
                onPress={() =>
                  setDraft(
                    Object.fromEntries(editable.map((e) => [e.key, String(a.action[e.key])])),
                  )
                }
              >
                <PenLine size={14} color="#A3A3A3" />
                <Text>Edit</Text>
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={decide.isPending}
              onPress={() => decide.mutate({ id: a.id, decision: 'deny' })}
            >
              <Text>{VERB[a.kind]?.no ?? 'Deny'}</Text>
            </Button>
          </View>
          {a.allowable && !cut && !compact ? (
            <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
              {a.conversationId ? (
                <Pressable
                  disabled={decide.isPending}
                  onPress={() => decide.mutate({ id: a.id, decision: 'conversation' })}
                  className="py-1 active:opacity-70"
                >
                  <Text className="text-[13px] text-primary">Approve, and allow in this chat</Text>
                </Pressable>
              ) : null}
              <Pressable
                disabled={decide.isPending}
                onPress={() => decide.mutate({ id: a.id, decision: 'always' })}
                className="py-1 active:opacity-70"
              >
                <Text className="text-[13px] text-primary">Approve, and always allow</Text>
              </Pressable>
              <Text className="text-[12px] text-muted">
                Always allow is confirmed on another device, or by a code we email you.
              </Text>
            </View>
          ) : null}
          {(a.kind === 'rule.add' || a.kind === 'device.add') && !compact ? (
            <EmailConfirm id={a.id} />
          ) : null}
          {!compact && a.kind !== 'rule.add' && a.kind !== 'device.add' ? (
            <Pressable
              disabled={decide.isPending}
              onPress={() => decide.mutate({ id: a.id, decision: 'handled' })}
              accessibilityRole="button"
              className="self-start py-1 active:opacity-70"
            >
              <Text className="text-[13px] text-muted">I did it myself (nothing is sent)</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <View className="flex-row items-center justify-between gap-3">
          <Text
            className={cn(
              'text-[13px] font-sans-medium',
              a.status === 'done' && 'text-success',
              a.status === 'uncertain' && 'text-orange',
              (a.status === 'not_run' || a.status === 'denied') && 'text-danger',
              !['done', 'uncertain', 'not_run', 'denied'].includes(a.status) && 'text-muted',
            )}
          >
            {windowEnds && secondsLeft > 0 ? `Sending in ${secondsLeft} s` : STATUS_LABEL[a.status]}
          </Text>
          {(windowEnds && secondsLeft > 0) || canUndoAfter ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={undo.isPending}
              onPress={() => undo.mutate(a.id)}
            >
              <RotateCcw size={14} color="#097BFF" />
              <Text className="text-primary">Undo</Text>
            </Button>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** Copy a long field (a message, a description) as written, to paste it somewhere yourself. */
function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      onPress={async () => {
        await Clipboard.setStringAsync(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      accessibilityRole="button"
      accessibilityLabel="Copy"
      hitSlop={8}
      className="flex-row items-center gap-1 rounded-lg px-2 py-0.5 active:opacity-70 web:hover:bg-tab-card"
    >
      {copied ? <Check size={12} color="#2BB673" /> : <Copy size={12} color="#A3A3A3" />}
      <Text className="text-[12px] text-muted">{copied ? 'Copied' : 'Copy'}</Text>
    </Pressable>
  );
}

/** The button says what happens: "Send email", not "Approve". */
const VERB: Record<string, { yes: string; no: string }> = {
  'email.send': { yes: 'Send email', no: "Don't send" },
  'email.reply': { yes: 'Send reply', no: "Don't send" },
  'agentmail.reply': { yes: 'Send reply', no: "Don't send" },
  'email.draft': { yes: 'Save draft', no: "Don't save" },
  'calendar.create': { yes: 'Add to calendar', no: "Don't add" },
  'calendar.move': { yes: 'Move it', no: 'Keep it' },
  'calendar.decline': { yes: 'Decline', no: 'Not now' },
  'calendar.delete': { yes: 'Delete event', no: 'Keep it' },
  'call.place': { yes: 'Place the call', no: "Don't call" },
  'code.pr': { yes: 'Open pull request', no: 'Not now' },
  'app.publish': { yes: 'Publish', no: 'Not now' },
  'app.share': { yes: 'Share', no: 'Not now' },
  'errand.plan': { yes: 'Start the errand', no: 'Not now' },
};

/** Fields the card shows in its own shape rather than as rows. */
const SHAPED = new Set(['Subject', 'Event', 'When', 'Event id', 'To']);

/**
 * An email reads like an email (recipients as chips, the subject as its headline) and an event
 * like an event (its title, the time in words, how long). Everything else stays a row.
 */
function shapeOf(
  a: Approval,
  fields: { label: string; value: string }[],
): {
  headline: string | null;
  when: string | null;
  length: string | null;
  to: string[];
  rest: { label: string; value: string }[];
} {
  const get = (l: string) => fields.find((f) => f.label === l)?.value ?? null;
  const email = a.kind.startsWith('email.') || a.kind === 'agentmail.reply';
  const event = a.kind.startsWith('calendar.');
  if (!email && !event) return { headline: null, when: null, length: null, to: [], rest: fields };
  const to = email
    ? (get('To') ?? '')
        .split(/,\s*/)
        .map((x) => x.trim())
        .filter(Boolean)
    : [];
  const whenRaw = event ? (get('When') ?? get('Moves to')) : null;
  let length: string | null = null;
  const [s0, e0] = (whenRaw ?? '').split(' → ');
  if (s0 && e0) {
    const mins = Math.round((Date.parse(e0) - Date.parse(s0)) / 60_000);
    if (mins > 0 && mins < 24 * 60) {
      const zone = Intl.DateTimeFormat()
        .resolvedOptions()
        .timeZone?.split('/')
        .pop()
        ?.replace(/_/g, ' ');
      const dur =
        mins % 60 === 0
          ? `${mins / 60} hr`
          : mins < 60
            ? `${mins} min`
            : `${Math.floor(mins / 60)} hr ${mins % 60} min`;
      length = zone ? `${dur} · ${zone} time` : dur;
    }
  }
  return {
    headline: email ? get('Subject') : get('Event'),
    when: event && whenRaw && !get('Moves to') ? readableValue(whenRaw) : null,
    length: event && !get('Moves to') ? length : null,
    to,
    rest: fields.filter(
      (f) => !SHAPED.has(f.label) || (f.label === 'When' && Boolean(get('Moves to'))),
    ),
  };
}

/**
 * A rule or a new device is confirmed on a second device; with only this one, by the code
 * emailed to you: Email me a code, type it, Confirm.
 */
function EmailConfirm({ id }: { id: string }) {
  const send = useEmailCode();
  const decide = useDecide();
  const [code, setCode] = useState('');
  const failed =
    decide.error instanceof ApiError && decide.error.code === 'wrong_code'
      ? 'That code isn’t right, or it expired.'
      : send.isError
        ? send.error instanceof ApiError && send.error.code === 'no_email'
          ? 'This agent has no email yet. On a trial, Keep it with your email first.'
          : 'Couldn’t send it. Try again.'
        : null;
  return (
    <View className="gap-2">
      {send.isSuccess ? (
        <View className="flex-row items-center gap-2">
          <TextInput
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            placeholder="6-digit code"
            placeholderTextColor="#A3A3A3"
            accessibilityLabel="The code from your email"
            className="w-36 rounded-xl border border-line bg-canvas px-3 py-2 font-sans text-[15px] text-ink"
          />
          <Button
            disabled={code.length !== 6 || decide.isPending}
            onPress={() => decide.mutate({ id, decision: 'once', emailCode: code })}
          >
            <Text>{decide.isPending ? 'Confirming…' : 'Confirm'}</Text>
          </Button>
        </View>
      ) : (
        <Pressable
          disabled={send.isPending}
          onPress={() => send.mutate(id)}
          accessibilityRole="button"
          className="self-start py-1 active:opacity-70"
        >
          <Text className="text-[13px] text-primary">
            {send.isPending ? 'Sending…' : 'Only this device? Email me a code'}
          </Text>
        </Pressable>
      )}
      {failed ? <Text className="text-[13px] text-danger">{failed}</Text> : null}
    </View>
  );
}
