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
 * The brain's models, built on the connector gateway (PLAN §2.3, D23). The gateway adds the real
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
      const p = createOpenAICompatible({
        name: 'ollama',
        baseURL,
        apiKey: PLACEHOLDER_KEY,
        includeUsage: true,
      });
      return { brain: p(ids.brain), fast: p(ids.fast) };
    }
  }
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
  // Every call is metered here, chat and background drafts alike (Codex S09 #8).
  return {
    provider,
    brainId: ids.brain,
    fastId: ids.fast,
    brain: wrapLanguageModel({
      model: m.brain as WrappableModel,
      middleware: meter(db, provider, ids.brain),
    }),
    fast: wrapLanguageModel({
      model: m.fast as WrappableModel,
      middleware: meter(db, provider, ids.fast),
    }),
  };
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
