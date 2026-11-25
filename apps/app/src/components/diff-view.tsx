import { ChevronDown, ChevronRight, FileMinus, FilePlus, FileText } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { MONO } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { type DiffFile, parseDiff } from '@/lib/code';

/**
 * The diff the owner approves (PLAN C9; GitHub "Files changed", 21st File Diff): one panel per
 * file with its +/− counts, collapsible, unified lines with numbers, green additions and red
 * deletions. Long files start folded so a big change stays fast on a phone.
 */
const FOLD_LINES = 160;
/** Lines drawn at once; the rest one tap away, so nothing is hidden before you approve. */
const PAGE_LINES = 1_200;

export function DiffView({ diff, truncated }: { diff: string; truncated?: boolean }) {
  const files = useMemo(() => parseDiff(diff), [diff]);
  if (!files.length) return <Text className="text-[14px] text-muted">No changes.</Text>;
  return (
    <View className="gap-3">
      {files.map((f) => (
        <FilePanel key={f.path} f={f} />
      ))}
      {truncated ? (
        <Text className="text-[13px] text-muted">
          The diff is long; the rest is in the pull request once it opens.
        </Text>
      ) : null}
    </View>
  );
}

function FilePanel({ f }: { f: DiffFile }) {
  const [open, setOpen] = useState(f.lines.length <= FOLD_LINES);
  const [shown, setShown] = useState(PAGE_LINES);
  const Icon = f.status === 'added' ? FilePlus : f.status === 'deleted' ? FileMinus : FileText;
  const lines = f.lines.slice(0, shown);
  return (
    <View className="overflow-hidden rounded-tile border border-line bg-surface">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        className="flex-row items-center gap-2.5 px-3.5 py-3 active:opacity-70"
      >
        {open ? (
          <ChevronDown size={15} color="#A3A3A3" />
        ) : (
          <ChevronRight size={15} color="#A3A3A3" />
        )}
        <Icon size={15} color={f.status === 'deleted' ? '#FF4A2A' : '#097BFF'} />
        <Text
          className="flex-1 text-[13px] text-ink"
          style={{ fontFamily: MONO }}
          numberOfLines={1}
        >
          {f.path}
        </Text>
        <Text className="text-[12px] text-success">+{f.additions}</Text>
        <Text className="text-[12px] text-danger">−{f.deletions}</Text>
      </Pressable>
      {open ? (
        f.status === 'binary' ? (
          <Text className="border-t border-line px-3.5 py-3 text-[13px] text-muted">
            Binary file
          </Text>
        ) : (
          <ScrollView
            horizontal
            className="border-t border-line"
            contentContainerClassName="min-w-full"
          >
            <View className="min-w-full py-1">
              {lines.map((l) => (
                <DiffRow key={l.key} kind={l.kind} text={l.text} old={l.old} nu={l.new} />
              ))}
              {f.lines.length > lines.length ? (
                <Pressable onPress={() => setShown((n) => n + PAGE_LINES)} className="px-3.5 py-2">
                  <Text className="text-[12px] text-primary">
                    Show {Math.min(PAGE_LINES, f.lines.length - lines.length)} more lines (
                    {f.lines.length - lines.length} left)
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </ScrollView>
        )
      ) : null}
    </View>
  );
}

function DiffRow({
  kind,
  text,
  old,
  nu,
}: {
  kind: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
  old: number | null;
  nu: number | null;
}) {
  if (kind === 'hunk') {
    return (
      <View className="bg-primary/5 px-3.5 py-1">
        <Text className="text-[12px] text-muted" style={{ fontFamily: MONO }}>
          {text || '···'}
        </Text>
      </View>
    );
  }
  return (
    <View
      className={cn(
        'flex-row',
        kind === 'add' && 'bg-success/10',
        kind === 'del' && 'bg-danger/10',
      )}
    >
      <Text
        className="w-10 pr-1.5 text-right text-[11px] leading-5 text-muted"
        style={{ fontFamily: MONO }}
      >
        {old ?? ''}
      </Text>
      <Text
        className="w-10 pr-1.5 text-right text-[11px] leading-5 text-muted"
        style={{ fontFamily: MONO }}
      >
        {nu ?? ''}
      </Text>
      <Text
        className={cn(
          'w-4 text-[12px] leading-5',
          kind === 'add' ? 'text-success' : kind === 'del' ? 'text-danger' : 'text-muted',
        )}
        style={{ fontFamily: MONO }}
      >
        {kind === 'add' ? '+' : kind === 'del' ? '−' : ' '}
      </Text>
      <Text selectable className="pr-4 text-[12px] leading-5 text-ink" style={{ fontFamily: MONO }}>
        {text || ' '}
      </Text>
    </View>
  );
}
