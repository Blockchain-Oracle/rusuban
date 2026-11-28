import { AsyncLocalStorage } from 'node:async_hooks';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { MODEL } from '@rusuban/shared';
import { type LanguageModel, type LanguageModelMiddleware, wrapLanguageModel } from 'ai';
import type { Config } from '../config.ts';
import { gateway } from '../core/gateway.ts';
import { getSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';
import { usage } from '../db/schema.ts';
import { modelCostMicros } from '../modules/usage/usage.ts';

/**
 * The brain's models, built on the connector gateway. The gateway adds the real
 * key, so the SDKs get a placeholder; base URLs come from the live gateway list, never hard-coded.
 */

export type BrainProvider = keyof typeof MODEL.byProvider;
export const BRAIN_PROVIDERS = Object.keys(MODEL.byProvider) as BrainProvider[];

/** The gateway injects the provider key; SDKs still want a non-empty one. */
const PLACEHOLDER_KEY = 'sprites';

export interface Brain {
  provider: BrainProvider;
  brainId: string;
  fastId: string;
  brain: LanguageModel;
  fast: LanguageModel;
  /** The brain provider's own fast model, when the fast writer runs elsewhere (Ollama). */
  fastBackup?: LanguageModel;
  /**
   * Writes drafts the owner reviews before anything is sent (visitor replies, money claims):
   * Ollama when it is connected (measured 27 Nov: right for drafts, not yet for notes), else `fast`.
   */
  drafter: LanguageModel;
  drafterId: string;
}

/** Builds both models for a provider from its SDK base URL (gateway base + API path). */
export function modelsFor(
  provider: BrainProvider,
  baseURL: string,
  ids: { brain: string; fast: string },
): Pick<Brain, 'brain' | 'fast'> {
  switch (provider) {
    case 'openai': {
      const p = createOpenAI({ baseURL, apiKey: PLACEHOLDER_KEY });
      return { brain: p(ids.brain), fast: p(ids.fast) };
    }
    case 'anthropic': {
      const p = createAnthropic({ baseURL, apiKey: PLACEHOLDER_KEY });
      return { brain: p(ids.brain), fast: p(ids.fast) };
    }
    case 'gemini': {
      const p = createGoogleGenerativeAI({ baseURL, apiKey: PLACEHOLDER_KEY });
      return { brain: p(ids.brain), fast: p(ids.fast) };
    }
    case 'ollama': {
      // Ollama Cloud returns JSON to a schema (notes, why lines); the SDK only asks for it so.
      const base = {
        name: 'ollama',
        baseURL,
        apiKey: PLACEHOLDER_KEY,
        includeUsage: true,
        supportsStructuredOutputs: true,
      };
      const p = createOpenAICompatible(base);
      // The fast writer answers without a thinking pass: measured on Ollama Cloud, 0.5–1.2 s instead
      // of 2–30 s, same valid JSON (Kimi models keep theirs; without it they drop the schema).
      const quick = createOpenAICompatible({
        ...base,
        transformRequestBody: (body) =>
          /^kimi/.test(String(body.model)) ? body : { reasoning_effort: 'none', ...body },
      });
      const json = (m: LanguageModel) =>
        wrapLanguageModel({ model: m as WrappableModel, middleware: jsonInPrompt });
      return { brain: json(p(ids.brain)), fast: json(quick(ids.fast)) };
    }
  }
}

/**
 * Ollama Cloud ignores a requested JSON schema (measured 27 Nov on glm-5.3: its own field names,
 * sometimes in a code fence) but follows one written into the prompt exactly. So a call that wants
 * JSON gets the schema as its first instruction, and the reply is cleaned down to the object.
 */
const jsonInPrompt: LanguageModelMiddleware = {
  specificationVersion: 'v4',
  transformParams: async ({ params }) => {
    const rf = params.responseFormat;
    if (rf?.type !== 'json' || !rf.schema) return params;
    const content = `Reply with one JSON object only: no code fences, no other text. It must match this JSON Schema exactly (the same property names, nothing extra):\n${JSON.stringify(rf.schema)}`;
    return { ...params, prompt: [{ role: 'system', content }, ...params.prompt] };
  },
  wrapGenerate: async ({ doGenerate, params }) => {
    const r = await doGenerate();
    if (params.responseFormat?.type !== 'json') return r;
    return {
      ...r,
      content: r.content.map((c) => (c.type === 'text' ? { ...c, text: jsonOnly(c.text) } : c)),
    };
  },
};

/** The JSON object inside a reply: thinking, fences and chatter around it dropped. */
export function jsonOnly(text: string): string {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  return start >= 0 && end > start ? t.slice(start, end + 1) : t;
}

/** Settings → Models: per-provider overrides of the default model ids. */
type ModelOverrides = Partial<Record<BrainProvider, { brain?: string; fast?: string }>>;

export async function loadBrain(
  db: Db,
  config: Config,
  log: (m: string) => void,
): Promise<Brain | null> {
  const gw = await gateway(db, log);
  if (!gw) return null;
  // Settings → Models picks the provider; the installer's choice is the default.
  const configured = (getSetting<string>(db, 'brain.provider') ?? config.BRAIN_PROVIDER) as
    | BrainProvider
    | undefined;
  const provider =
    configured && gw.has(configured) ? configured : BRAIN_PROVIDERS.find((p) => gw.has(p));
  if (!provider) return null;
  const overrides = getSetting<ModelOverrides>(db, 'models')?.[provider] ?? {};
  const ids = { ...MODEL.byProvider[provider], ...overrides };
  const baseURL = `${gw.baseUrl(provider)}${MODEL.apiPath[provider]}`;
  const m = modelsFor(provider, baseURL, ids);
  // Notes and why lines stay on the brain's own fast model unless the owner picks another writer
  // (measured on 20 real notes, 27 Nov: OpenAI mini 95% of facts right, the best Ollama model 75%).
  // Ollama writes the drafts the owner reviews before sending.
  const writer = fastWriter(db, gw, provider);
  const drafter = draftWriter(db, gw, provider);
  // Another connected provider takes over when this one says it has no credit left.
  const spare = SPARE_ORDER.find((p) => p !== provider && gw.has(p));
  const spareIds = spare
    ? { ...MODEL.byProvider[spare], ...(getSetting<ModelOverrides>(db, 'models')?.[spare] ?? {}) }
    : null;
  const spareModels =
    spare && spareIds
      ? modelsFor(spare, `${gw.baseUrl(spare)}${MODEL.apiPath[spare]}`, spareIds)
      : null;
  // Every call is metered here, chat and background drafts alike.
  const own = (model: LanguageModel, id: string, backup: 'brain' | 'fast') =>
    wrapLanguageModel({
      model: model as WrappableModel,
      middleware: [
        ...(spare && spareModels && spareIds
          ? [
              failover(
                provider,
                spare,
                wrapLanguageModel({
                  model: spareModels[backup] as WrappableModel,
                  middleware: meter(db, spare, spareIds[backup]),
                }),
                log,
              ),
            ]
          : []),
        meter(db, provider, id),
      ],
    });
  return {
    provider,
    brainId: ids.brain,
    fastId: writer?.id ?? ids.fast,
    brain: own(m.brain, ids.brain, 'brain'),
    fast: writer
      ? wrapLanguageModel({
          model: writer.model as WrappableModel,
          middleware: meter(db, writer.provider, writer.id),
        })
      : own(m.fast, ids.fast, 'fast'),
    ...(writer ? { fastBackup: own(m.fast, ids.fast, 'fast') } : {}),
    drafterId: drafter?.id ?? ids.fast,
    drafter: drafter
      ? wrapLanguageModel({
          model: drafter.model as WrappableModel,
          middleware: meter(db, drafter.provider, drafter.id),
        })
      : own(m.fast, ids.fast, 'fast'),
  };
}

/** Which connected provider steps in when the brain's own has run out of credit. */
const SPARE_ORDER: BrainProvider[] = ['ollama', 'anthropic', 'gemini', 'openai'];

/** How long to stay on the spare before trying the out-of-credit provider again. */
const OUT_OF_CREDIT_MS = 10 * 60_000;

const outOfCreditUntil = new Map<string, number>();

/** When the spare was out of credit too (nothing left to answer with). */
let allOutAt = 0;
/** Every connected model said "out of credit" in the last few minutes. */
export const allModelsOutOfCredit = () => Date.now() - allOutAt < 5 * 60_000;

/** "No credits", "insufficient_quota", a 402: the account needs topping up, not a retry. */
export function isOutOfCredit(err: unknown): boolean {
  const e = err as { statusCode?: number; message?: string; responseBody?: string } | null;
  if (e?.statusCode === 402) return true;
  return /no credits|insufficient[_ ]quota|exceeded your current quota|credit balance is too low|billing/i.test(
    `${e?.message ?? ''} ${e?.responseBody ?? ''}`,
  );
}

/**
 * Sends a call to the spare provider when the main one answers that it is out of credit, and
 * keeps sending there for a while, so a lapsed bill slows the agent down instead of stopping it.
 */
export function failover(
  provider: string,
  spare: string,
  backup: LanguageModel,
  log: (m: string) => void,
): LanguageModelMiddleware {
  const b = backup as unknown as {
    doGenerate: (p: unknown) => Promise<never>;
    doStream: (p: unknown) => Promise<never>;
  };
  const down = () => (outOfCreditUntil.get(provider) ?? 0) > Date.now();
  const trip = (err: unknown) => {
    if (!isOutOfCredit(err)) throw err;
    if (!down()) log(`[brain] ${provider} is out of credit; using ${spare} for now`);
    outOfCreditUntil.set(provider, Date.now() + OUT_OF_CREDIT_MS);
  };
  // The spare out of credit as well: remembered, so the thread can say why there's no answer.
  const spareCall = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (err) {
      if (isOutOfCredit(err)) {
        if (!allModelsOutOfCredit()) log(`[brain] ${spare} is out of credit too`);
        allOutAt = Date.now();
      }
      throw err;
    }
  };
  return {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate, params }) => {
      if (down()) return spareCall(() => b.doGenerate(params));
      try {
        return await doGenerate();
      } catch (err) {
        trip(err);
        return spareCall(() => b.doGenerate(params));
      }
    },
    wrapStream: async ({ doStream, params }) => {
      if (down()) return spareCall(() => b.doStream(params));
      try {
        return await doStream();
      } catch (err) {
        trip(err);
        return spareCall(() => b.doStream(params));
      }
    },
  };
}

/** Drafts on Ollama when connected (setting `models.drafter`: 'ollama' by default, or 'brain'). */
function draftWriter(
  db: Db,
  gw: NonNullable<Awaited<ReturnType<typeof gateway>>>,
  brainProvider: BrainProvider,
): { provider: BrainProvider; id: string; model: LanguageModel } | null {
  const pick = (getSetting<string>(db, 'models.drafter') ?? 'ollama') as BrainProvider | 'brain';
  if (pick === 'brain' || pick === brainProvider || !gw.has(pick)) return null;
  const id = MODEL.drafter[pick as keyof typeof MODEL.drafter] ?? MODEL.byProvider[pick].fast;
  const baseURL = `${gw.baseUrl(pick)}${MODEL.apiPath[pick]}`;
  return { provider: pick, id, model: modelsFor(pick, baseURL, { brain: id, fast: id }).fast };
}

/** The fast writer on another provider: Ollama when connected and not switched off. */
function fastWriter(
  db: Db,
  gw: NonNullable<Awaited<ReturnType<typeof gateway>>>,
  brainProvider: BrainProvider,
): { provider: BrainProvider; id: string; model: LanguageModel } | null {
  // Notes stay on the brain's provider unless the owner chooses otherwise (see the measurement).
  const pick = (getSetting<string>(db, 'models.writer') ?? 'brain') as BrainProvider | 'brain';
  if (pick === 'brain' || pick === brainProvider || !gw.has(pick)) return null;
  const overrides = getSetting<ModelOverrides>(db, 'models')?.[pick] ?? {};
  const id = overrides.fast ?? MODEL.byProvider[pick].fast;
  const baseURL = `${gw.baseUrl(pick)}${MODEL.apiPath[pick]}`;
  return { provider: pick, id, model: modelsFor(pick, baseURL, { brain: id, fast: id }).fast };
}

type WrappableModel = Parameters<typeof wrapLanguageModel>[0]['model'];

/** What a model call is for, so its usage lands on the run or job (set by the run engine). */
export const usageScope = new AsyncLocalStorage<{ runId?: string; jobId?: string }>();

type V4Usage = {
  inputTokens: { total?: number; cacheRead?: number };
  outputTokens: { total?: number };
};

/** Counts tokens and their estimated cost for every generate and stream call. */
function meter(db: Db, provider: string, modelId: string): LanguageModelMiddleware {
  const record = (u: V4Usage | undefined) => {
    if (!u) return;
    const input = u.inputTokens?.total ?? 0;
    const output = u.outputTokens?.total ?? 0;
    if (input + output === 0) return;
    const scope = usageScope.getStore();
    try {
      db.insert(usage)
        .values({
          service: provider,
          unit: 'tokens',
          units: input + output,
          costMicros: modelCostMicros(modelId, {
            inputTokens: input,
            outputTokens: output,
            cachedInputTokens: u.inputTokens?.cacheRead,
          }),
          runId: scope?.runId ?? null,
          jobId: scope?.jobId ?? null,
        })
        .run();
    } catch {
      // Metering never breaks a model call.
    }
  };
  return {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate();
      record(result.usage as V4Usage);
      return result;
    },
    wrapStream: async ({ doStream }) => {
      const result = await doStream();
      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              if (part.type === 'finish') record(part.usage as V4Usage);
              controller.enqueue(part);
            },
          }),
        ),
      };
    },
  };
}
