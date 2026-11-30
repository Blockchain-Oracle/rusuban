import { isCloud } from '../../core/mode.ts';
import type { ErrandReason, ErrandWait } from '../../db/schema.ts';
import { SESSION_SECONDS } from '../../integrations/browserbase.ts';

/**
 * How a web errand ended and what it waits on, in one table: the same words on the errand
 * page, in the thread note and in the push. Code sets the reason (never the model), so an
 * errand never ends with "The browser session ended." and nothing else (rule 1).
 */

export type { ErrandReason, ErrandWait };

/** The fix the page offers: run it again (a look reruns; a plan errand drafts a new card). */
export type ErrandFix = 'retry' | 'connect' | null;

export interface ReasonView {
  id: ErrandReason;
  text: string;
  fix: ErrandFix;
  fixLabel: string | null;
}

/** Minutes of work a session leaves: the run stops a minute before Browserbase would cut it. */
export const RUN_MINUTES = Math.max(1, Math.round(SESSION_SECONDS / 60 - 1));

const RETRY = { fix: 'retry' as const, fixLabel: 'Try again' };

const REASONS: Record<ErrandReason, (site: string) => Omit<ReasonView, 'id'>> = {
  signin: (site) => ({
    text: `${site} asked you to sign in`,
    fix: 'retry',
    fixLabel: 'Try again and sign in',
  }),
  human_check: (site) => ({
    text: `${site} asked to check you're human`,
    fix: 'retry',
    fixLabel: 'Try again and do the check',
  }),
  time_up: () => ({
    text: isCloud()
      ? `Time ran out: a browser errand on Rusuban Cloud gets about ${RUN_MINUTES} minutes`
      : `Time ran out after ${RUN_MINUTES} minutes`,
    ...RETRY,
  }),
  steps_used: () => ({ text: 'It used all its steps without finishing', ...RETRY }),
  stuck: (site) => ({
    text: `It got stuck on ${site}, repeating steps that changed nothing`,
    ...RETRY,
  }),
  page_failed: (site) => ({ text: `${site} didn't load`, ...RETRY }),
  connection_dropped: () => ({ text: 'The connection to the browser dropped', ...RETRY }),
  restarted: () => ({
    text: 'Rusuban restarted, which closed the browser. Nothing more was done',
    ...RETRY,
  }),
  browser_hours: () => ({
    text: "This month's browser hours are used up",
    fix: null,
    fixLabel: null,
  }),
  plan_denied: () => ({ text: 'You said no to the plan', fix: null, fixLabel: null }),
  plan_expired: () => ({ text: 'The plan card expired before you decided', ...RETRY }),
  no_browser: () => ({
    text: 'Web errands need Browserbase connected',
    fix: 'connect',
    fixLabel: 'See how to add it',
  }),
  no_brain: () => ({ text: 'No AI service is connected yet', fix: null, fixLabel: null }),
  unknown: () => ({ text: 'It stopped before finishing', ...RETRY }),
};

/** The site as the errand page names it: its host without "www.". */
export function siteOf(url: string | null | undefined): string {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : 'The site';
  } catch {
    return 'The site';
  }
}

export function reasonView(reason: ErrandReason, url: string | null | undefined): ReasonView {
  return { id: reason, ...REASONS[reason](siteOf(url)) };
}

/** An error thrown while running, sorted into a reason by its words and status. */
export function classifyErrandError(err: unknown): ErrandReason {
  const status = (err as { status?: number } | null)?.status;
  const text = `${String(err)} ${(err as { bodySnippet?: string } | null)?.bodySnippet ?? ''}`;
  if (/Browserbase is not connected/i.test(text)) return 'no_browser';
  if (/No model connected/i.test(text)) return 'no_brain';
  if (
    status === 402 ||
    status === 429 ||
    /(minutes|hours|quota|usage).{0,40}(exceeded|reached|used up|limit)/i.test(text)
  )
    return 'browser_hours';
  if (/net::ERR_|Navigation|page\.goto|Timeout \d+ms exceeded/i.test(text)) return 'page_failed';
  if (
    /has been closed|WebSocket|ECONNRESET|socket hang up|disconnected|Connection closed/i.test(text)
  )
    return 'connection_dropped';
  return 'unknown';
}

const HUMAN_CHECK =
  /recaptcha|hcaptcha|turnstile|cf-challenge|challenges\.cloudflare\.com|verify (that )?you are (a )?human|are you a robot|security check|press (and|&) hold/i;
const PASSWORD_FIELD = /textbox "[^"\n]*(password|passcode)[^"\n]*"/i;
const SIGNIN_URL = /\/(log-?in|sign-?in|signin|auth|session|account\/login|accounts\/signin)\b/i;

/**
 * A page the agent can't get past on its own: a sign-in (a password field, or a login address)
 * or a check that you're human. Code decides, so the owner is asked at once.
 */
export function blockerOn(snapshot: string, url: string): 'signin' | 'human_check' | null {
  if (HUMAN_CHECK.test(snapshot) || HUMAN_CHECK.test(url)) return 'human_check';
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {}
  if (PASSWORD_FIELD.test(snapshot) || SIGNIN_URL.test(path)) return 'signin';
  return null;
}

/**
 * Why a run that was still open stopped: it was waiting on the owner for something, the time
 * ran out, or the browser went away.
 */
export function openEndReason(waitingOn: ErrandWait | null, timeUp: boolean): ErrandReason {
  if (waitingOn === 'signin') return 'signin';
  if (waitingOn === 'human_check') return 'human_check';
  if (waitingOn === 'steps') return 'steps_used';
  if (timeUp) return 'time_up';
  return 'connection_dropped';
}
