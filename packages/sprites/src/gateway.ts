import { GATEWAY, SPRITES_API } from '@rusuban/shared';
import { z } from 'zod';

/**
 * Sprites connector gateway client. Works only from inside a running Sprite: the gateway
 * authenticates the Sprite and injects the provider key, so we never send Authorization headers.
 * Connection ids and base URLs are discovered at runtime from `GET /v1/gateway/list`.
 */

/**
 * The live list (probe, 2026-11-25) sends `scopes` as null, a string or an array, so it is
 * normalised to an array. Only `provider` and `gateway_base_url` are relied on; descriptive
 * fields accept null so one odd connector never hides every other one.
 */
const scopesSchema = z
  .union([z.array(z.string()), z.string(), z.null()])
  .optional()
  .transform((v) => (v == null ? [] : Array.isArray(v) ? v : v.split(/[\s,]+/).filter(Boolean)));

export const gatewayConnectionSchema = z.looseObject({
  provider: z.string(),
  display_name: z.string().nullish(),
  description: z.string().nullish(),
  gateway_base_url: z.string(),
  scopes: scopesSchema,
  usage_snippet: z.string().nullish(),
  request_scopes_url: z.string().nullish(),
});

export const gatewayListSchema = z.looseObject({
  connections: z.array(gatewayConnectionSchema).default([]),
  available: z
    .array(z.looseObject({ provider: z.string(), setup_url: z.string().optional() }))
    .optional(),
});

export type GatewayConnection = z.infer<typeof gatewayConnectionSchema>;
export type GatewayList = z.infer<typeof gatewayListSchema>;

export type GatewayErrorKind =
  | 'not_in_sprite'
  | 'endpoint_not_allowed'
  | 'not_found'
  | 'not_connected'
  | 'upstream'
  | 'timeout'
  | 'network';

export class GatewayError extends Error {
  readonly kind: GatewayErrorKind;
  readonly status: number | undefined;
  readonly provider: string;
  readonly path: string;
  readonly bodySnippet: string | undefined;

  constructor(args: {
    kind: GatewayErrorKind;
    provider: string;
    path: string;
    status?: number;
    bodySnippet?: string;
    message?: string;
  }) {
    super(
      args.message ??
        `${args.provider} ${args.path}: ${args.kind}${args.status ? ` (${args.status})` : ''}`,
    );
    this.name = 'GatewayError';
    this.kind = args.kind;
    this.status = args.status;
    this.provider = args.provider;
    this.path = args.path;
    this.bodySnippet = args.bodySnippet;
  }
}

const SNIPPET_CHARS = 300;

function classify(status: number, body: string): GatewayErrorKind {
  if (status === 401) return 'not_in_sprite';
  if (status === 403 && /endpoint not allowed/i.test(body)) return 'endpoint_not_allowed';
  if (status === 404) return 'not_found';
  return 'upstream';
}

export async function listGateway(fetchImpl: typeof fetch = fetch): Promise<GatewayList> {
  const res = await fetchImpl(SPRITES_API.gatewayList, {
    signal: AbortSignal.timeout(GATEWAY.timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new GatewayError({
      kind: classify(res.status, text),
      provider: 'gateway',
      path: '/v1/gateway/list',
      status: res.status,
      bodySnippet: text.slice(0, SNIPPET_CHARS),
    });
  }
  return gatewayListSchema.parse(JSON.parse(text));
}

export interface GatewayRequestInit extends Omit<RequestInit, 'signal'> {
  timeoutMs?: number;
  /** 1 for reads, 0 for executors (an executor retry could double-send). */
  retries?: number;
  signal?: AbortSignal;
}

export interface GatewayClient {
  connections: readonly GatewayConnection[];
  has(provider: string): boolean;
  baseUrl(provider: string): string;
  fetch(provider: string, path: string, init?: GatewayRequestInit): Promise<Response>;
  json<T = unknown>(provider: string, path: string, init?: GatewayRequestInit): Promise<T>;
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/** Told about every finished gateway request (after retries), e.g. to count usage per service. */
export type GatewayObserver = (call: {
  provider: string;
  path: string;
  ok: boolean;
  status: number | undefined;
}) => void;

export function createGatewayClient(
  list: GatewayList,
  fetchImpl: typeof fetch = fetch,
  observe?: GatewayObserver,
): GatewayClient {
  const byProvider = new Map<string, GatewayConnection>();
  for (const c of list.connections) if (!byProvider.has(c.provider)) byProvider.set(c.provider, c);
  // A Custom API connector stands in for a provider by its name (e.g. "composio" when the
  // dedicated connector refused the key); a dedicated connector of that provider always wins.
  for (const c of list.connections) {
    const alias = c.provider === 'custom_api' ? c.display_name?.trim().toLowerCase() : undefined;
    if (alias && !byProvider.has(alias)) byProvider.set(alias, c);
  }

  const baseUrl = (provider: string): string => {
    const c = byProvider.get(provider);
    if (!c) {
      throw new GatewayError({
        kind: 'not_connected',
        provider,
        path: '',
        message: `No ${provider} connector is available to this Sprite`,
      });
    }
    return c.gateway_base_url.replace(/\/+$/, '');
  };

  const doFetch = async (
    provider: string,
    path: string,
    init: GatewayRequestInit = {},
  ): Promise<Response> => {
    try {
      const res = await fetchOnce(provider, path, init);
      observe?.({ provider, path, ok: true, status: res.status });
      return res;
    } catch (err) {
      const status = err instanceof GatewayError ? err.status : undefined;
      if (!(err instanceof GatewayError && err.kind === 'not_connected'))
        observe?.({ provider, path, ok: false, status });
      throw err;
    }
  };

  const fetchOnce = async (
    provider: string,
    path: string,
    init: GatewayRequestInit,
  ): Promise<Response> => {
    const { timeoutMs = GATEWAY.timeoutMs, retries = GATEWAY.readRetries, signal, ...rest } = init;
    const url = `${baseUrl(provider)}${path.startsWith('/') ? path : `/${path}`}`;
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let res: Response;
      try {
        res = await fetchImpl(url, { ...rest, signal: merged });
      } catch (err) {
        const kind: GatewayErrorKind = timeout.aborted ? 'timeout' : 'network';
        if (attempt < retries && !signal?.aborted) {
          await sleep(GATEWAY.retryBackoffMs * 2 ** attempt);
          continue;
        }
        throw new GatewayError({
          kind,
          provider,
          path,
          message: `${provider} ${path}: ${kind} (${String(err)})`,
        });
      }
      if (res.ok) return res;
      if (RETRYABLE.has(res.status) && attempt < retries) {
        await res.body?.cancel();
        await sleep(GATEWAY.retryBackoffMs * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      throw new GatewayError({
        kind: classify(res.status, text),
        provider,
        path,
        status: res.status,
        bodySnippet: text.slice(0, SNIPPET_CHARS),
      });
    }
  };

  return {
    connections: list.connections,
    has: (provider) => byProvider.has(provider),
    baseUrl,
    fetch: doFetch,
    async json<T>(provider: string, path: string, init?: GatewayRequestInit): Promise<T> {
      const res = await doFetch(provider, path, {
        ...init,
        headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
      });
      return (await res.json()) as T;
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
