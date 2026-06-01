// Server-only OpenAI client + env validation.
//
// The `import 'server-only'` line at the top is a build-time guard: if
// anything ever tries to bundle this module into a client component,
// the Next.js build will fail with a clear error. The OpenAI SDK
// should never end up in the browser bundle.

// eslint-disable-next-line @typescript-eslint/no-unused-vars
import "server-only";
import OpenAI from "openai";

// Default model. Can be overridden by setting FEATHERLESS_MODEL in
// .env.local (or the deployment environment).
const DEFAULT_MODEL = "gpt-4.1-mini";

// Validate required env vars and return the config. Throws a clear
// error if FEATHERLESS_API_KEY is missing — surfaces the problem at
// first use instead of as a confusing 500 later in the request.
export function requireEnv(): { apiKey: string; model: string } {
  const apiKey = process.env.FEATHERLESS_API_KEY;
  if (!apiKey) {
    throw new Error(
      "FEATHERLESS_API_KEY is not set. Copy .env.example to .env.local " +
        "and fill it in, or set the env var in your deployment."
    );
  }
  const model = process.env.FEATHERLESS_MODEL ?? DEFAULT_MODEL;
  return { apiKey, model };
}

// Lazily construct the OpenAI client. We don't connect on import —
// the SDK constructor just stores the config — so this module is
// cheap to import and easy to test.
let cachedClient: OpenAI | null = null;
let cachedApiKey: string | null = null;

export function getOpenAIClient(): OpenAI {
  const { apiKey } = requireEnv();
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new OpenAI({
      apiKey,
      baseURL: "https://api.featherless.ai/v1",
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

// Read the configured model name. We re-read the env on every call so
// tests and hot-reloads pick up changes without a server restart.
export function getModel(): string {
  return requireEnv().model;
}
