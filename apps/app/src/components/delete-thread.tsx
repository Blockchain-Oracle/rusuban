import { useMutation } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { queryClient } from '@/lib/query';
import { useAgent } from '@/lib/session';

/** Why a thread can't be deleted right now, in words. */
const REFUSED: Record<string, string> = {
  busy: 'Your agent is still answering in this thread. Try again when it’s done.',
  card_waiting:
    'A card from this thread is waiting for your OK. Approve or deny it first, then delete the thread.',
  agent_thread: 'This is your agent’s own thread on Home: it can’t be deleted.',
};

export function useDeleteThread() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(agent, `/api/conversations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: (_r, id) => {
      queryClient.removeQueries({ queryKey: ['messages', id] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

/**
 * Asks before a thread is deleted (its messages go; Activity and Approvals keep the record), and
 * says plainly when it can't be yet.
 */
export function DeleteThreadSheet({
  thread,
  onClose,
  onDeleted,
}: {
  thread: { id: string; title: string | null } | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const del = useDeleteThread();
  const phone = useWindowDimensions().width < 640;
  if (!thread) return null;
  const code = del.error instanceof ApiError ? del.error.code : del.error ? 'error' : null;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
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
            phone ? 'rounded-t-[28px] pb-10' : 'max-w-[420px] rounded-[24px]',
          )}
        >
          <View className="h-12 w-12 items-center justify-center rounded-[16px] bg-danger/10">
            <Trash2 size={22} color="#FF4A2A" />
          </View>
          <View className="gap-2">
            <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
              Delete this thread?
            </Text>
            <Text className="text-[15px] leading-6 text-muted">
              “{thread.title ?? 'New thread'}” and its messages are removed. What your agent did
              stays in Activity, and its cards stay in Approvals.
            </Text>
            {code ? (
              <Text className="text-[14px] leading-5 text-danger">
                {REFUSED[code] ?? 'Couldn’t delete it. Try again in a moment.'}
              </Text>
            ) : null}
          </View>
          <View className="gap-2">
            <Button
              size="lg"
              variant="destructive"
              disabled={del.isPending}
              onPress={() =>
                del.mutate(thread.id, {
                  onSuccess: () => {
                    onClose();
                    onDeleted?.();
                  },
                })
              }
            >
              <Text>{del.isPending ? 'Deleting…' : 'Delete thread'}</Text>
            </Button>
            <Button size="lg" variant="ghost" onPress={onClose}>
              <Text>Keep it</Text>
            </Button>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** The trash button at the top right of an open thread. */
export function DeleteThreadButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Delete this thread"
      hitSlop={8}
      className="h-9 w-9 items-center justify-center rounded-xl active:opacity-70 web:hover:bg-danger/10"
    >
      <Trash2 size={17} color="#A3A3A3" />
    </Pressable>
  );
}
