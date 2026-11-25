import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Terminal,
} from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { MONO } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import type { CodeStep } from '@/lib/code';

/**
 * The coding agent's live steps (PLAN C5, C9; 21st "Agent Activity" pattern): what it says,
 * each command it runs flipping from running to done with its output a tap away, the files it
 * edits, and its plan as a checklist. Newest last, like a terminal.
 */
export function CodeSteps({ steps, live }: { steps: CodeStep[]; live: boolean }) {
  const plan = steps.find((s) => s.kind === 'plan');
  const lines = steps.filter((s) => s.kind !== 'plan');
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(-40);
  return (
    <View className="gap-3">
      {plan?.items?.length ? (
        <View className="gap-2 rounded-tile bg-surface p-4">
          <Text className="font-sans-medium text-[13px] text-muted">{plan.text}</Text>
          {plan.items.map((i) => (
            <View key={i.text} className="flex-row items-start gap-2.5">
              <View
                className={cn(
                  'mt-0.5 h-4 w-4 items-center justify-center rounded-[5px] border',
                  i.done ? 'border-primary bg-primary' : 'border-line',
                )}
              >
                {i.done ? <Check size={11} color="#FFFFFF" strokeWidth={3} /> : null}
              </View>
              <Text
                className={cn('flex-1 text-[14px] leading-5', i.done ? 'text-muted' : 'text-ink')}
              >
                {i.text}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <View className="rounded-tile bg-surface p-4">
        {lines.length > shown.length ? (
          <Pressable onPress={() => setAll(true)} className="pb-3">
            <Text className="text-[13px] text-primary">
              Show {lines.length - shown.length} earlier steps
            </Text>
          </Pressable>
        ) : null}
        {shown.map((s) => (
          <StepLine key={`${s.seq}-${s.at}-${s.kind}-${s.ref ?? s.text.slice(0, 24)}`} s={s} />
        ))}
        {live ? (
          <View className="flex-row items-center gap-2.5 pt-1">
            <ActivityIndicator size="small" color="#097BFF" />
            <Text className="text-[13px] text-muted">Working…</Text>
          </View>
        ) : null}
        {!shown.length && !live ? (
          <Text className="text-[14px] text-muted">No steps yet.</Text>
        ) : null}
      </View>
    </View>
  );
}

function StepLine({ s }: { s: CodeStep }) {
  const [open, setOpen] = useState(false);
  if (s.kind === 'command') {
    const failed = s.state === 'done' && s.exitCode !== 0 && s.exitCode !== null;
    const cmd = s.text.replace(/^\/bin\/(ba)?sh -l?c\s+/, '').replace(/^["']|["']$/g, '');
    return (
      <View className="pb-3">
        <Pressable
          onPress={() => s.output && setOpen((v) => !v)}
          className="flex-row items-start gap-2.5"
        >
          <View
            className={cn(
              'mt-0.5 h-5 w-5 items-center justify-center rounded-md',
              failed ? 'bg-danger/15' : 'bg-tab-card',
            )}
          >
            {s.state === 'running' ? (
              <ActivityIndicator size="small" color="#097BFF" />
            ) : (
              <Terminal size={12} color={failed ? '#FF4A2A' : '#A3A3A3'} />
            )}
          </View>
          <Text
            className="flex-1 text-[13px] leading-5 text-ink"
            style={{ fontFamily: MONO }}
            numberOfLines={open ? undefined : 2}
          >
            {cmd}
          </Text>
          {s.state === 'done' ? (
            <Text className={cn('text-[12px]', failed ? 'text-danger' : 'text-muted')}>
              {failed ? `exit ${s.exitCode}` : 'ok'}
            </Text>
          ) : null}
          {s.output ? (
            open ? (
              <ChevronDown size={14} color="#A3A3A3" />
            ) : (
              <ChevronRight size={14} color="#A3A3A3" />
            )
          ) : null}
        </Pressable>
        {open && s.output ? (
          <View className="ml-7 mt-2 rounded-lg bg-tab-card p-3">
            <Text
              selectable
              className="text-[12px] leading-[18px] text-ink"
              style={{ fontFamily: MONO }}
            >
              {s.output}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }
  if (s.kind === 'files') {
    return (
      <View className="flex-row items-start gap-2.5 pb-3">
        <View className="mt-0.5 h-5 w-5 items-center justify-center rounded-md bg-primary/10">
          <FileCode2 size={12} color="#097BFF" />
        </View>
        <Text className="flex-1 text-[14px] leading-5 text-ink">{s.text}</Text>
      </View>
    );
  }
  if (s.kind === 'error') {
    return (
      <View className="flex-row items-start gap-2.5 pb-3">
        <AlertTriangle size={16} color="#FF4A2A" />
        <Text className="flex-1 text-[14px] leading-5 text-danger">{s.text}</Text>
      </View>
    );
  }
  return (
    <View className="flex-row items-start gap-2.5 pb-3">
      <View
        className={cn(
          'mt-2 h-1.5 w-1.5 rounded-full',
          s.kind === 'message' ? 'bg-primary' : 'bg-muted',
        )}
      />
      <Text
        className={cn(
          'flex-1 text-[14px] leading-5',
          s.kind === 'message' ? 'text-ink' : 'text-muted',
        )}
      >
        {s.text}
      </Text>
    </View>
  );
}
