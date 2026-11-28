import { useMutation, useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { api } from './api';
import { queryClient } from './query';
import { useAgent } from './session';

/** An approval card as the agent stores it. Fields are exactly what will be sent. */
export interface Approval {
  id: string;
  kind: string;
  status:
    | 'pending'
    | 'approved'
    | 'denied'
    | 'superseded'
    | 'expired'
    | 'handled'
    | 'cancelled'
    | 'consumed'
    | 'done'
    | 'not_run'
    | 'uncertain';
  decision: string | null;
  conversationId: string | null;
  /** The stored call's arguments (the fields the owner may edit before approving). */
  action: Record<string, unknown>;
  basis: string | null;
  preview: {
    title: string;
    fields: { label: string; value: string }[];
    reasons: string[];
    undoWindowMs: number;
    irreversible: string | null;
  };
  result: Record<string, unknown> | null;
  undo: Record<string, unknown> | null;
  supersedesId: string | null;
  /** Off the always-ask floor, so it may become a rule ("Allow in this chat", "Always allow"). */
  allowable?: boolean;
  expiresAt: number;
  decidedAt: number | null;
  createdAt: number;
}

/** 'handled': the owner did it themselves; nothing is sent. */
export type Decision = 'once' | 'conversation' | 'always' | 'deny' | 'handled';

const haptic = (kind: 'success' | 'warning') => {
  if (Platform.OS === 'web') return;
  void Haptics.notificationAsync(
    kind === 'success'
      ? Haptics.NotificationFeedbackType.Success
      : Haptics.NotificationFeedbackType.Warning,
  );
};

export function usePendingApprovals() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['approvals', 'pending'],
    queryFn: () => api<{ items: Approval[] }>(agent, '/api/approvals'),
  });
}

export function useRecentApprovals() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['approvals', 'recent'],
    queryFn: () => api<{ items: Approval[] }>(agent, '/api/approvals?status=recent'),
  });
}

export function useApproval(id: string) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['approval', id],
    queryFn: () => api<Approval>(agent, `/api/approvals/${id}`),
  });
}

function store(a: Approval) {
  queryClient.setQueryData(['approval', a.id], a);
  queryClient.setQueryData<{ items: Approval[] }>(['approvals', 'pending'], (old) => ({
    items: (old?.items ?? []).filter((x) => x.id !== a.id || a.status === 'pending'),
  }));
}

/** Decide with an optimistic card update; the server's compare-and-set has the final word. */
export function useDecide() {
  const agent = useAgent();
  return useMutation({
    mutationFn: ({
      id,
      decision,
      emailCode,
    }: {
      id: string;
      decision: Decision;
      emailCode?: string;
    }) =>
      api<{ approval: Approval; sendAt: number | null }>(agent, `/api/approvals/${id}/decide`, {
        body: { decision, ...(emailCode ? { emailCode } : {}) },
      }),
    onMutate: ({ id, decision }) => {
      haptic(decision === 'deny' ? 'warning' : 'success');
      const prev = queryClient.getQueryData<Approval>(['approval', id]);
      if (prev)
        store({
          ...prev,
          status: decision === 'deny' ? 'denied' : decision === 'handled' ? 'handled' : 'approved',
          decision,
        });
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) store(ctx.prev);
    },
    onSuccess: (res) => store(res.approval),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['approvals'] }),
  });
}

/** One device only: the code that confirms a rule or a new device, sent to the owner's email. */
export function useEmailCode() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ sent: true }>(agent, `/api/approvals/${encodeURIComponent(id)}/email-code`, {
        method: 'POST',
      }),
  });
}

export function useUndo() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ result: string; reason?: string; approval?: Approval }>(
        agent,
        `/api/approvals/${id}/undo`,
        {
          method: 'POST',
          body: {},
        },
      ),
    onSuccess: (res) => {
      if (res.approval) store(res.approval);
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
    },
  });
}

export function useEditApproval() {
  const agent = useAgent();
  return useMutation({
    mutationFn: ({ id, args }: { id: string; args: Record<string, unknown> }) =>
      api<{ status: string; approval?: Approval }>(agent, `/api/approvals/${id}/edit`, {
        body: { args },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['case'] });
    },
  });
}

/** Text arguments the owner can rewrite before approving, with their card labels. */
export const EDITABLE: { key: string; label: string; long?: boolean }[] = [
  { key: 'subject', label: 'Subject' },
  { key: 'title', label: 'Title' },
  { key: 'body', label: 'Message', long: true },
  { key: 'description', label: 'Description', long: true },
  { key: 'goal', label: 'Goal', long: true },
  { key: 'mayAgree', label: 'May agree to' },
];

/** "send an email" from the card title, for "Rusuban wants to …". */
export const verbOf = (a: Approval) => a.preview.title.replace(/^./, (c) => c.toLowerCase());

export const STATUS_LABEL: Record<Approval['status'], string> = {
  pending: 'Waiting for you',
  approved: 'Approved · sending soon',
  consumed: 'Sending…',
  done: 'Done',
  denied: 'You said no',
  superseded: 'Replaced by your edit',
  expired: 'Expired · nothing was sent',
  handled: 'You did it yourself',
  cancelled: 'Cancelled before sending',
  not_run: 'Not done',
  uncertain: 'May have run',
};
