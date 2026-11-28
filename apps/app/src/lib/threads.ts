import { useMutation } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryClient } from '@/lib/query';
import { useAgent } from '@/lib/session';

/**
 * Starts a job in words (the start sheets). The agent writes the thread, its first message and
 * the run together under the id made here, so a retry with the same id reopens that thread and
 * starts nothing twice: a start is never lost if the app closes or the answer drops.
 */
export function useStartThread() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (b: { id: string; text: string }) =>
      api<{ conversationId: string; started: boolean }>(agent, '/api/threads', {
        method: 'POST',
        body: b,
      }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['conversations'] }),
  });
}
