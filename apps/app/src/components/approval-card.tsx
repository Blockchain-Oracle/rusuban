import { Link } from 'expo-router';
import { CalendarDays, Mail, RotateCcw, ShieldCheck } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { type Approval, STATUS_LABEL, useDecide, useUndo, verbOf } from '@/lib/approvals';
import { cn } from '@/lib/cn';

/**
 * An approval card (PLAN C4, surfaces §4): the action in plain words, the fields exactly as they
 * will be sent (never JSON), "Because you said …", an honest undo line, and the decision buttons.
 * The same record renders inline in chat (compact) and as the detail sheet/panel (full).
 */

const ICON: Record<string, typeof Mail> = { email: Mail, calendar: CalendarDays };
const LONG_FIELDS = new Set(['Message', 'Description']);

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
}: {
  approval: Approval;
  compact?: boolean;
}) {
  const decide = useDecide();
  const undo = useUndo();
  const Icon = ICON[a.kind.split('.')[0] ?? ''] ?? ShieldCheck;
  const windowEnds =
    a.status === 'approved' && a.decidedAt ? a.decidedAt + a.preview.undoWindowMs : null;
  const secondsLeft = useCountdown(windowEnds);
  const canUndoAfter = a.status === 'done' && a.undo && !(a.undo as { undone?: boolean }).undone;
  const fields = compact ? a.preview.fields.slice(0, 3) : a.preview.fields;

  return (
    <View className="gap-4 rounded-card border border-line bg-surface p-4">
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-tile bg-primary/10">
          <Icon size={18} color="#097BFF" />
        </View>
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
        {fields.map((f) => (
          <View
            key={f.label}
            className={cn(LONG_FIELDS.has(f.label) ? 'gap-1.5' : 'flex-row gap-3')}
          >
            <Text className="w-20 text-[13px] text-muted">{f.label}</Text>
            <Text
              selectable
              numberOfLines={compact && LONG_FIELDS.has(f.label) ? 4 : undefined}
              className={cn(
                'flex-1 text-[15px] leading-5 text-ink',
                LONG_FIELDS.has(f.label) && 'rounded-tile bg-tab-card p-3',
              )}
            >
              {f.value}
            </Text>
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

      {a.status === 'pending' ? (
        <>
          <Text className="text-[13px] text-muted">
            {a.preview.undoWindowMs > 0
              ? `After you approve, you have ${a.preview.undoWindowMs / 1000} s to undo.`
              : (a.preview.irreversible ?? 'You can undo this afterwards.')}
          </Text>
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              disabled={decide.isPending}
              onPress={() => decide.mutate({ id: a.id, decision: 'once' })}
            >
              <Text>Approve</Text>
            </Button>
            <Button
              variant="outline"
              disabled={decide.isPending}
              onPress={() => decide.mutate({ id: a.id, decision: 'deny' })}
            >
              <Text>Deny</Text>
            </Button>
          </View>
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
