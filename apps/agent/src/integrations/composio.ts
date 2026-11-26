import type { GatewayClient } from '@rusuban/sprites';
import type { Config } from '../config.ts';
import { offNow } from '../core/sources.ts';

/**
 * Composio tool execution through the gateway (PLAN §11b: Custom API connector "composio",
 * prefix /api/v3.1, envelope {data, successful, error, log_id}). Connected account ids come from
 * the agent config (written by the installer), because the Sprite cannot list accounts.
 */

export type ComposioToolkit = 'gmail' | 'googlecalendar' | 'googledrive';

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
}

/** The Rusuban source each toolkit belongs to (Connections can switch one off). */
const TOOLKIT_SOURCE: Record<ComposioToolkit, string> = {
  gmail: 'gmail',
  googlecalendar: 'calendar',
  googledrive: 'drive',
};

export async function composioExecute<T = unknown>(
  gw: GatewayClient,
  config: Config,
  call: ComposioCall,
): Promise<T> {
  const source = TOOLKIT_SOURCE[call.toolkit];
  if (offNow(source))
    throw new ComposioError(call.slug, `${source} is disconnected in Rusuban (Connections)`);
  const account = config.COMPOSIO_ACCOUNTS[call.toolkit];
  if (!account) throw new ComposioError(call.slug, `no ${call.toolkit} account connected`);
  const res = await gw.json<ComposioResult<T>>('composio', `/api/v3.1/tools/execute/${call.slug}`, {
    method: 'POST',
    body: JSON.stringify({
      connected_account_id: account,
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
