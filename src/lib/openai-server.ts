// Server-only OpenAI client + env validation.
//
// The `import 'server-only'` line at the top is a build-time guard: if
// anything ever tries to bundle this module into a client component,
// the Next.js build will fail with a clear error. The OpenAI SDK
// should never end up in the browser bundle.

import "server-only";
import OpenAI from "openai";

export type AIProvider = "featherless" | "cerebras";

export function getProvider(): AIProvider {
  return (process.env.AI_PROVIDER as AIProvider) ?? "featherless";
}

const PROVIDER_CONFIGS = {
  cerebras: {
    baseURL: "https://api.cerebras.ai/v1",
    defaultModel: "gpt-oss-120b",
  },
  featherless: {
    baseURL: "https://api.featherless.ai/v1",
    defaultModel: "gpt-4.1-mini",
  },
} as const;

export function requireEnv(runtimeProvider?: AIProvider): { apiKey: string; model: string; provider: AIProvider } {
  const provider = runtimeProvider ?? getProvider();
  const apiKeyEnv = provider === "cerebras" ? "CEREBRAS_API_KEY" : "FEATHERLESS_API_KEY";
  const apiKey = process.env[apiKeyEnv];
  if (!apiKey) {
    throw new Error(
      `${apiKeyEnv} is not set. Copy .env.example to .env.local and fill it in.`
    );
  }
  const modelEnv = provider === "cerebras" ? "CEREBRAS_MODEL" : "FEATHERLESS_MODEL";
  const model = process.env[modelEnv] ?? PROVIDER_CONFIGS[provider].defaultModel;
  return { apiKey, model, provider };
}

let cachedClient: OpenAI | null = null;
let cachedApiKey: string | null = null;
let cachedProvider: AIProvider | null = null;

export function getOpenAIClient(runtimeProvider?: AIProvider): OpenAI {
  const { apiKey, provider } = requireEnv(runtimeProvider);
  if (!cachedClient || cachedApiKey !== apiKey || cachedProvider !== provider) {
    const config = PROVIDER_CONFIGS[provider];
    cachedClient = new OpenAI({
      apiKey,
      baseURL: config.baseURL,
    });
    cachedApiKey = apiKey;
    cachedProvider = provider;
  }
  return cachedClient;
}

export function getModel(runtimeProvider?: AIProvider): string {
  return requireEnv(runtimeProvider).model;
}
