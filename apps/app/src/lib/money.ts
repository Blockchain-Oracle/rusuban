import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Approval } from './approvals';
import { queryClient } from './query';
import { useAgent } from './session';

/** Money back as the agent stores it. Merchant text is shown as plain text only. */
export type CaseKind =
  | 'refund_owed'
  | 'bill_increase'
  | 'trial_converting'
  | 'duplicate_charge'
  | 'delay_claim'
  | 'warranty';
export type CaseStage = 'found' | 'drafted' | 'sent' | 'replied' | 'resolved' | 'dismissed';

export interface Case {
  id: string;
  kind: CaseKind;
  merchant: string;
  merchantDomain: string | null;
  amountMinor: number | null;
  currency: string | null;
  recoveredMinor: number | null;
  summary: string;
  deadline: string | null;
  stage: CaseStage;
  threadId: string | null;
  replyable: boolean;
  boxFolderId: string | null;
  approvalId: string | null;
  chaseCount: number;
  nextChaseAt: number | null;
  sentAt: number | null;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
}

export interface CaseEvent {
  id: number;
  kind: string;
  title: string;
  at: number;
  detail: {
    email?: { from?: string; subject?: string; date?: string; text?: string };
    [k: string]: unknown;
  };
}

/** A price rise or a trial about to bill: a charge coming, never money owed. */
export interface ComingCharge {
  id: string;
  kind: CaseKind;
  merchant: string;
  merchantDomain: string | null;
  amountMinor: number | null;
  currency: string | null;
  deadline: string | null;
  summary: string;
}

export interface MoneySummary {
  /** Owed back to the owner only (refunds, double charges, delay claims), by currency. */
  open: Record<string, number>;
  owedCount?: number;
  recovered: Record<string, number>;
  /** Every open case, of any kind. */
  openCount: number;
  unknownAmounts: number;
  coming?: ComingCharge[];
  comingCount?: number;
  /** Delays and warranties the owner could claim for (not owed yet). */
  claims?: number;
  lastScanAt: number | null;
  scanning: boolean;
}

export type PaymentStatus = 'paid' | 'failed' | 'refunded' | 'upcoming';

export interface Payment {
  id: string;
  merchant: string;
  merchantDomain: string | null;
  product: string | null;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  recurring: boolean;
  period: 'week' | 'month' | 'year' | null;
  cardLast4: string | null;
  occurredAt: number;
  sources: string[];
  paidLaterBy: string | null;
}

export interface Subscription {
  merchant: string;
  merchantDomain: string | null;
  product: string | null;
  amountMinor: number;
  currency: string;
  period: 'week' | 'month' | 'year' | null;
  lastPaidAt: number | null;
  nextAt: number | null;
  payments: number;
}

/** Cases that mean money owed back (the rest are charges coming, or a warranty). */
export const OWED_KINDS: CaseKind[] = ['refund_owed', 'duplicate_charge'];
/** Claims the owner could make: nobody has agreed to pay yet. */
export const CLAIM_KINDS: CaseKind[] = ['delay_claim', 'warranty'];

export const KIND_LABEL: Record<CaseKind, string> = {
  refund_owed: 'Refund owed',
  bill_increase: 'Price going up',
  trial_converting: 'Trial turning paid',
  duplicate_charge: 'Charged twice',
  delay_claim: 'Delay claim',
  warranty: 'Warranty',
};

export const STAGE_LABEL: Record<CaseStage, string> = {
  found: 'Found',
  drafted: 'Claim drafted',
  sent: 'Waiting on them',
  replied: 'They replied',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
};

const ZERO_DECIMAL = new Set(['JPY', 'XOF', 'KRW']);

export function money(minor: number, currency: string): string {
  const zero = ZERO_DECIMAL.has(currency);
  const value = zero ? minor : minor / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      // "₦7,353", not "NGN 7,353": the local symbol reads better on a card.
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits: zero || minor % 100 === 0 ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(zero ? 0 : 2)}`;
  }
}

/** The biggest currency first ("₦7,353 + $1"), for cards that show one headline number. */
export function headline(byCurrency: Record<string, number>): { main: string; more: string[] } {
  const parts = Object.entries(byCurrency)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([c, v]) => money(v, c));
  // Nothing yet reads as a dash: "US$0" would claim a currency and a total nobody measured.
  return { main: parts[0] ?? '—', more: parts.slice(1) };
}

export const caseAmount = (c: Case) =>
  c.amountMinor !== null && c.currency ? money(c.amountMinor, c.currency) : null;

export function useMoney() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['money'],
    queryFn: () => api<MoneySummary>(agent, '/api/money'),
  });
}

export function useCases(which: 'open' | 'closed' | 'all' = 'all') {
  const agent = useAgent();
  return useQuery({
    queryKey: ['cases', which],
    queryFn: () => api<{ items: Case[] }>(agent, `/api/cases?which=${which}`),
  });
}

export function useCase(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['case', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{
        case: Case;
        timeline: CaseEvent[];
        approval: Approval | null;
        calls: { id: string; status: string; createdAt: number; summary: string | null }[];
      }>(agent, `/api/cases/${encodeURIComponent(id as string)}`),
  });
}

type CaseAction =
  | { id: string; action: 'dismiss' | 'reopen' | 'draft' }
  | { id: string; action: 'resolve'; amount?: string };

export function useCaseAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: CaseAction) =>
      api<Case>(agent, `/api/cases/${encodeURIComponent(a.id)}/${a.action}`, {
        method: 'POST',
        body: a.action === 'resolve' ? { amount: a.amount || undefined } : {},
      }),
    onSettled: (_d, _e, a) => {
      void queryClient.invalidateQueries({ queryKey: ['case', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['cases'] });
      void queryClient.invalidateQueries({ queryKey: ['money'] });
    },
  });
}

export function useScan() {
  const agent = useAgent();
  return useMutation({
    mutationFn: () => api(agent, '/api/money/scan', { method: 'POST' }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['money'] });
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

export function usePayments() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['payments'],
    queryFn: () =>
      api<{
        items: Payment[];
        subscriptions: Subscription[];
        /** Paid since the 1st in the owner's timezone, by currency (every payment, not a page). */
        paidThisMonth?: Record<string, number>;
        /** Whether a Gmail account is connected for the scan to read. */
        gmail?: boolean;
        lastScanAt: number | null;
        scanning: boolean;
      }>(agent, '/api/payments'),
  });
}
