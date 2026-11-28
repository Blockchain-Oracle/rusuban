import { useMutation, useQuery } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { api } from './api';
import type { Approval } from './approvals';
import { queryClient } from './query';
import { useAgent } from './session';

/** Phone calls as the agent stores them. Transcript lines are shown as plain text. */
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
  /** Its recording on the agent: being fetched, saved (plays here), or none. */
  recording: 'pending' | 'saved' | 'none' | null;
  recordingBytes: number | null;
  /** What code read from the call (modules/calls/agreement.ts on the agent). */
  agreed: CallAgreement | null;
  /** The cards proposed after it (a calendar event, the agreement in writing, a draft). */
  followUps: string[] | null;
  createdAt: number;
  updatedAt: number;
}

export interface CallAgreement {
  kind: 'time' | 'unclear_time' | 'refund' | 'contact' | 'no_answer' | 'refused' | 'other';
  start?: string;
  end?: string;
  facts: {
    result: string | null;
    saidAs: string | null;
    location: string | null;
    reference: string | null;
    ownerAction: string | null;
    contactName: string | null;
    contactEmail: string | null;
    refundAmount: string | null;
    refundTimeline: string | null;
    outcome: string | null;
  };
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

/** Call them again: a new call card with the same business, number and goal (it waits for OK). */
export function useCallAgain() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ call: Call; approval: Approval }>(agent, `/api/calls/${encodeURIComponent(id)}/again`, {
        method: 'POST',
      }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['calls'] }),
  });
}

/**
 * Where the player reads the call's recording. Phones pass the device token as a header (the
 * native player sends it with each range it reads); the web player can't send headers, so the
 * web fetches the file once with the token and plays it from memory.
 */
export function useRecordingSource(id: string, saved: boolean) {
  const agent = useAgent();
  const url = `${agent.url}/api/calls/${encodeURIComponent(id)}/recording`;
  const web = useQuery({
    queryKey: ['call-recording', agent.url, id],
    enabled: saved && Platform.OS === 'web',
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
    queryFn: async () => {
      const res = await fetch(url, { headers: { authorization: `Bearer ${agent.token}` } });
      if (!res.ok) throw new Error(`recording ${res.status}`);
      return URL.createObjectURL(await res.blob());
    },
  });
  if (!saved) return { source: null, failed: false, retry: () => {} };
  if (Platform.OS !== 'web')
    return {
      source: { uri: url, headers: { authorization: `Bearer ${agent.token}` } },
      failed: false,
      retry: () => {},
    };
  return {
    source: web.data ? { uri: web.data } : null,
    failed: web.isError,
    retry: () => void web.refetch(),
  };
}
