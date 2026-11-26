import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { MODEL } from '@rusuban/shared';
import type { LanguageModel } from 'ai';
import type { Config } from '../config.ts';
import { gateway } from '../core/gateway.ts';
import { getSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';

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
  return { provider, brainId: ids.brain, fastId: ids.fast, ...modelsFor(provider, baseURL, ids) };
}
