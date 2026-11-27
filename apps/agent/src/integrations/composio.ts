import type { GatewayClient } from '@rusuban/sprites';
import type { Config } from '../config.ts';
import { offNow } from '../core/sources.ts';

/**
 * Composio tool execution through the gateway (a Custom API connector named "composio",
 * prefix /api/v3.1, envelope {data, successful, error, log_id}). Gmail, Calendar and Drive use the
 * accounts the installer wrote into the config; every other app passes the account id the agent
 * stored when the owner connected it (never one a model supplied).
 */

export type BuiltInToolkit = 'gmail' | 'googlecalendar' | 'googledrive';
export type ComposioToolkit = BuiltInToolkit | (string & {});

export interface ComposioResult<T = unknown> {
  data?: T;
  successful?: boolean;
  error?: string | null;
  log_id?: string;
}

export class ComposioError extends Error {
  readonly slug: string;
  readonly logId?: string;
  constructor(slug: string, message: string, logId?: string) {
    super(`${slug}: ${message}`);
    this.slug = slug;
    this.logId = logId;
  }
}

export interface ComposioCall {
  slug: string;
  toolkit: ComposioToolkit;
  args: Record<string, unknown>;
  /** 0 for anything that changes the outside world (an executor retry could send twice). */
  retries: 0 | 1;
  /**
   * The connected account of an app linked in Rusuban (built-ins come from the config); null for
   * an app that needs no sign-in (its tools run without an account).
   */
  account?: string | null;
}

/** The Rusuban source each built-in toolkit belongs to; a linked app is its own source. */
const TOOLKIT_SOURCE: Record<BuiltInToolkit, string> = {
  gmail: 'gmail',
  googlecalendar: 'calendar',
  googledrive: 'drive',
};

export const isBuiltInToolkit = (t: string): t is BuiltInToolkit => t in TOOLKIT_SOURCE;
export const sourceOfToolkit = (t: string) => (isBuiltInToolkit(t) ? TOOLKIT_SOURCE[t] : t);

export async function composioExecute<T = unknown>(
  gw: GatewayClient,
  config: Config,
  call: ComposioCall,
): Promise<T> {
  const source = sourceOfToolkit(call.toolkit);
  if (offNow(source))
    throw new ComposioError(call.slug, `${source} is disconnected in Rusuban (Connections)`);
  const noAccount = call.account === null;
  const account =
    call.account ?? (isBuiltInToolkit(call.toolkit) ? config.COMPOSIO_ACCOUNTS[call.toolkit] : '');
  if (!account && !noAccount)
    throw new ComposioError(call.slug, `no ${call.toolkit} account connected`);
  const res = await gw.json<ComposioResult<T>>('composio', `/api/v3.1/tools/execute/${call.slug}`, {
    method: 'POST',
    body: JSON.stringify({
      ...(account ? { connected_account_id: account } : {}),
      user_id: config.COMPOSIO_USER_ID,
      version: 'latest',
      arguments: call.args,
    }),
    retries: call.retries,
  });
  if (res.successful === false || res.error)
    throw new ComposioError(call.slug, String(res.error ?? 'unsuccessful'), res.log_id);
  return res.data as T;
}
