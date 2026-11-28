import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { queryClient } from '@/lib/query';
import { useAgent } from '@/lib/session';
import { useIcon } from '@/lib/theme';

export type JobKind =
  | 'research'
  | 'call'
  | 'watcher'
  | 'code'
  | 'page'
  | 'case'
  | 'table'
  | 'folder'
  | 'paper';

const WORD: Record<JobKind, string> = {
  research: 'research',
  call: 'call',
  watcher: 'watcher',
  code: 'code task',
  page: 'live page',
  case: 'case',
  table: 'table',
  folder: 'folder and its papers',
  paper: 'paper',
};

/** The lists each kind shows up in, refreshed after it goes. */
const LISTS: Record<JobKind, string[][]> = {
  research: [['research']],
  call: [['calls']],
  watcher: [['watchers']],
  code: [['code-tasks']],
  page: [['mini-apps']],
  case: [['cases'], ['money']],
  table: [['tables']],
  folder: [['papers']],
  paper: [['papers']],
};

/**
 * The trash button beside Close on a job's page: one line to confirm, then it's gone. Anything
 * kept outside (a copy in Box, a pull request on GitHub) is said once, after.
 */
export function DeleteJobButton({ kind, id }: { kind: JobKind; id: string }) {
  const icon = useIcon();
  const agent = useAgent();
  const phone = useWindowDimensions().width < 640;
  const [open, setOpen] = useState(false);
  const del = useMutation({
    mutationFn: () =>
      api<{ deleted: true; kept: string[] }>(agent, `/api/jobs/${kind}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: (r) => {
      for (const key of LISTS[kind]) void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      if (!r.kept.length) leave();
    },
  });
  const leave = () => {
    setOpen(false);
    if (router.canGoBack()) router.back();
    else router.replace('/jobs');
  };
  const running = del.error instanceof ApiError && del.error.status === 409;
  return (
    <>
      <Pressable
        onPress={() => {
          // A refusal from before (it was running) isn't carried into a new try.
          del.reset();
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Delete this ${WORD[kind]}`}
        hitSlop={8}
        className="h-9 w-9 items-center justify-center rounded-xl active:opacity-70 web:hover:bg-danger/10"
      >
        <Trash2 size={17} color={icon.muted} />
      </Pressable>
      {open ? (
        <Modal transparent animationType="fade" visible onRequestClose={() => setOpen(false)}>
          <Pressable
            onPress={() => setOpen(false)}
            accessibilityLabel="Close"
            className={cn(
              'flex-1 bg-black/50',
              phone ? 'justify-end' : 'items-center justify-center p-6',
            )}
          >
            <Pressable
              onPress={() => {}}
              className={cn(
                'w-full gap-4 border border-line bg-surface p-6',
                phone ? 'rounded-t-[28px] pb-10' : 'max-w-[400px] rounded-[24px]',
              )}
            >
              {del.isSuccess ? (
                <>
                  <View className="gap-1.5">
                    <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
                      Deleted
                    </Text>
                    {del.data.kept.map((k) => (
                      <Text key={k} selectable className="text-[15px] leading-6 text-muted">
                        {k}
                      </Text>
                    ))}
                  </View>
                  <Button size="lg" onPress={leave}>
                    <Text>Done</Text>
                  </Button>
                </>
              ) : (
                <>
                  <View className="gap-1.5">
                    <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
                      Delete this {WORD[kind]}?
                    </Text>
                    <Text className="text-[15px] leading-6 text-muted">
                      {running ? 'It’s still running. Stop it first.' : 'It’s gone for good.'}
                    </Text>
                  </View>
                  {del.isError && !running ? (
                    <Text className="text-[14px] text-danger">Couldn't delete it. Try again.</Text>
                  ) : null}
                  <View className="gap-2">
                    <Button
                      size="lg"
                      variant="destructive"
                      disabled={del.isPending || running}
                      onPress={() => del.mutate()}
                    >
                      <Text>{del.isPending ? 'Deleting…' : 'Delete'}</Text>
                    </Button>
                    <Button size="lg" variant="ghost" onPress={() => setOpen(false)}>
                      <Text>Keep it</Text>
                    </Button>
                  </View>
                </>
              )}
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </>
  );
}
