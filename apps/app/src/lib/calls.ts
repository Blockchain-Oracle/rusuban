import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Approval } from './approvals';
import { queryClient } from './query';
import { useAgent } from './session';

/** Phone calls (PLAN C7) as the agent stores them. Transcript lines are shown as plain text. */
export type CallStatus =
  | 'awaiting_ok'
  | 'not_placed'
  | 'dialing'
  | 'in_progress'
  | 'processing'
  | 'done'
  | 'failed'
  | 'uncertain';

export interface Call {
  id: string;
  caseId: string | null;
  approvalId: string | null;
  business: string;
  toNumber: string;
  goal: string;
  mayAgree: string;
  status: CallStatus;
  startedAt: number | null;
  endedAt: number | null;
  durationSecs: number | null;
  transcript: { role: string; message: string; at?: number }[] | null;
  summary: string | null;
  outcome: Record<string, { value?: unknown; rationale?: string } | unknown> | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export const CALL_STATUS: Record<CallStatus, string> = {
  awaiting_ok: 'Waiting for your OK',
  not_placed: 'Not placed',
  dialing: 'Ringing…',
  in_progress: 'On the call',
  processing: 'Writing it up…',
  done: 'Done',
  failed: 'Failed',
  uncertain: 'May have run',
};

export const callIsLive = (c: Call) =>
  c.status === 'dialing' || c.status === 'in_progress' || c.status === 'processing';

export function useCalls() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['calls'],
    queryFn: () => api<{ items: Call[] }>(agent, '/api/calls'),
  });
}

export function useCall(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['call', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{ call: Call; approval: Approval | null }>(
        agent,
        `/api/calls/${encodeURIComponent(id as string)}`,
      ),
    // While a call is live the agent pushes updates; this is the fallback.
    refetchInterval: (q) => {
      const c = q.state.data?.call;
      return c && callIsLive(c) ? 5_000 : false;
    },
  });
}

/** "Call them" on a money-back case: drafts the call card (nothing dials until approved). */
export function useCaseCall() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { caseId: string; to: string }) =>
      api<{ call: Call }>(agent, `/api/cases/${encodeURIComponent(a.caseId)}/call`, {
        method: 'POST',
        body: { to: a.to },
      }),
    onSettled: (_d, _e, a) => {
      void queryClient.invalidateQueries({ queryKey: ['case', a.caseId] });
      void queryClient.invalidateQueries({ queryKey: ['calls'] });
    },
  });
}
