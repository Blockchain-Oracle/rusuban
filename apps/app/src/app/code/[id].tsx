import { openURL } from 'expo-linking';
import { useLocalSearchParams } from 'expo-router';
import { CheckCircle2, ExternalLink, GitPullRequest, XCircle } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { CodeSteps } from '@/components/code-steps';
import { DeleteJobButton } from '@/components/delete-job';
import { DiffView } from '@/components/diff-view';
import { LogoTile } from '@/components/logo-tile';
import { Action, MONO, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { useUndo } from '@/lib/approvals';
import { cn } from '@/lib/cn';
import {
  CODE_STATUS,
  type CodeTaskDetail,
  codeIsLive,
  ENGINE_LABEL,
  useCodeTask,
  useCodeTaskAction,
} from '@/lib/code';
import { timeAgo } from '@/lib/format';
import { RequirePaired } from '@/lib/session';

/**
 * A code task: live steps while the coding agent works, then the diff and
 * the checks it ran, and the one card that opens the pull request. After it opens: the link, and
 * Close PR to take it back.
 */
export default function CodeTaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequirePaired>
      <Sheet label="Code task" width={860} action={<DeleteJobButton kind="code" id={id} />}>
        <Task />
      </Sheet>
    </RequirePaired>
  );
}

function Task() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useCodeTask(id);
  return (
    <>
      {q.data ? <Detail d={q.data} /> : null}
      {q.isPending ? <ActivityIndicator color="#097BFF" /> : null}
      {q.isError ? <Text className="text-[15px] text-danger">Couldn't load this task.</Text> : null}
    </>
  );
}

function Detail({ d }: { d: CodeTaskDetail }) {
  const t = d.task;
  const live = codeIsLive(t);
  const act = useCodeTaskAction();
  const undo = useUndo();
  const [tab, setTab] = useState<'diff' | 'steps'>(
    t.status === 'ready' || t.status === 'pr_open' ? 'diff' : 'steps',
  );
  const hasDiff = Boolean(d.diff);
  const view = hasDiff ? tab : 'steps';
  const tone =
    t.status === 'failed'
      ? 'bg-danger/10'
      : t.status === 'ready'
        ? 'bg-orange/15'
        : t.status === 'pr_open'
          ? 'bg-success/10'
          : live
            ? 'bg-primary'
            : 'bg-surface';

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <LogoTile slug="github" name="GitHub" size={44} />
        <View className="flex-1">
          <Text className="font-sans-medium text-[18px] leading-6 text-ink" numberOfLines={3}>
            {t.task}
          </Text>
          <Text className="text-[13px] text-muted" style={{ fontFamily: MONO }} numberOfLines={1}>
            {t.repo}
            {t.baseBranch ? ` · ${t.baseBranch}` : ''}
            {t.baseSha ? ` @ ${t.baseSha.slice(0, 7)}` : ''}
          </Text>
        </View>
      </View>

      <View className={cn('flex-row items-center gap-3 rounded-tile px-4 py-3', tone)}>
        {live ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
        <Text
          className={cn(
            'flex-1 font-sans-medium text-[15px]',
            live ? 'text-primary-ink' : 'text-ink',
          )}
        >
          {CODE_STATUS[t.status]}
          {t.stat && !live ? ` · ${t.stat.files} file${t.stat.files === 1 ? '' : 's'}` : ''}
        </Text>
        {t.stat && !live ? (
          <Text className="text-[13px]">
            <Text className="text-[13px] text-success">+{t.stat.additions}</Text>{' '}
            <Text className="text-[13px] text-danger">−{t.stat.deletions}</Text>
          </Text>
        ) : null}
        <Text className={cn('text-[12px]', live ? 'text-primary-ink' : 'text-muted')}>
          {ENGINE_LABEL[t.engine]} · {timeAgo(t.createdAt)}
        </Text>
      </View>

      {t.error ? <Text className="text-[14px] leading-5 text-danger">{t.error}</Text> : null}

      {t.status === 'pr_open' && t.prUrl ? (
        <View className="gap-3 rounded-tile border border-line bg-surface p-4">
          <View className="flex-row items-center gap-2.5">
            <GitPullRequest size={18} color="#2BB673" />
            <Text className="flex-1 font-sans-medium text-[15px] text-ink">
              Pull request #{t.prNumber} is open
            </Text>
          </View>
          <Text className="text-[13px] text-muted" style={{ fontFamily: MONO }}>
            {t.branch}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <Pressable
              onPress={() => t.prUrl && void openURL(t.prUrl)}
              className="flex-row items-center gap-2 rounded-xl bg-primary px-4 py-2.5 active:opacity-80"
            >
              <ExternalLink size={14} color="#FFFFFF" />
              <Text className="font-sans-medium text-[14px] text-primary-ink">Open on GitHub</Text>
            </Pressable>
            {t.approvalId ? (
              <Action
                label={undo.isPending ? 'Closing…' : 'Close PR'}
                danger
                disabled={undo.isPending}
                onPress={() => t.approvalId && undo.mutate(t.approvalId)}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {t.status === 'ready' && d.approval?.status === 'pending' ? (
        <ApprovalCard approval={d.approval} />
      ) : null}
      {t.status === 'ready' || t.status === 'no_changes' ? (
        <View className="flex-row">
          <Action
            label="Discard this change"
            danger
            onPress={() => act.mutate({ id: t.id, action: 'cancel' })}
          />
        </View>
      ) : null}
      {t.status === 'ready' && d.approval && d.approval.status === 'denied' ? (
        <View className="gap-3 rounded-tile bg-surface p-4">
          <Text className="text-[14px] text-muted">You said no to this pull request.</Text>
          <View className="flex-row">
            <Action label="Ask again" onPress={() => act.mutate({ id: t.id, action: 'card' })} />
          </View>
        </View>
      ) : null}

      {t.summary && !live ? (
        <View className="gap-1.5 rounded-tile bg-surface p-4">
          <Text className="text-[13px] text-muted">What it says it did</Text>
          <Text selectable className="text-[14px] leading-6 text-ink">
            {t.summary}
          </Text>
        </View>
      ) : null}

      {t.tests ? (
        <View className="flex-row items-start gap-2.5 rounded-tile bg-surface p-4">
          {t.tests.exitCode === 0 ? (
            <CheckCircle2 size={18} color="#2BB673" />
          ) : (
            <XCircle size={18} color="#FF4A2A" />
          )}
          <View className="flex-1 gap-1">
            <Text className="font-sans-medium text-[14px] text-ink">
              {t.tests.exitCode === 0 ? 'Checks passed' : 'Checks failed'}
            </Text>
            <Text className="text-[12px] text-muted" style={{ fontFamily: MONO }} numberOfLines={2}>
              {t.tests.command.replace(/^\/bin\/(ba)?sh -l?c\s+/, '')}
            </Text>
          </View>
        </View>
      ) : null}
      {t.notes.length ? (
        <View className="gap-1">
          {t.notes.map((n) => (
            <Text key={n} className="text-[13px] leading-5 text-muted">
              {n}
            </Text>
          ))}
        </View>
      ) : null}

      {hasDiff ? (
        <View className="flex-row gap-5 border-b border-line">
          {(['diff', 'steps'] as const).map((k) => (
            <Pressable key={k} onPress={() => setTab(k)} className="pb-2">
              <Text
                className={cn(
                  'text-[15px]',
                  view === k ? 'font-sans-medium text-ink' : 'text-muted',
                )}
              >
                {k === 'diff' ? `Changes${d.files.length ? ` (${d.files.length})` : ''}` : 'Steps'}
              </Text>
              {view === k ? <View className="mt-1.5 h-0.5 rounded-full bg-primary" /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {view === 'diff' && d.diff ? (
        <DiffView diff={d.diff} truncated={t.diffTruncated} />
      ) : (
        <CodeSteps steps={t.steps} live={live} />
      )}

      {live ? (
        <View className="flex-row">
          <Action label="Stop" danger onPress={() => act.mutate({ id: t.id, action: 'cancel' })} />
        </View>
      ) : null}
    </View>
  );
}
