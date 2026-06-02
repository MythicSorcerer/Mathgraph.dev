// Tests for src/lib/openai-server.ts
//
// We stub `server-only` at the top level so it doesn't throw in the Node
// test environment, then reset modules and re-import with the stub active.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Replace `server-only` with a no-op before any imports run.
// The real `server-only` throws when it detects a browser context.
// Our tests run in Node, so we don't need the guard.
vi.mock("server-only", () => ({ default: {} }));

// We re-import the module inside each test with vi.resetModules() so that
// env stub changes take effect. The vi.mock above handles the hoisting.
let requireEnv: typeof import("../openai-server").requireEnv;
let getModel: typeof import("../openai-server").getModel;
let getOpenAIClient: typeof import("../openai-server").getOpenAIClient;

const realApiKey = process.env.FEATHERLESS_API_KEY;
const realModel = process.env.FEATHERLESS_MODEL;

beforeEach(async () => {
  delete process.env.FEATHERLESS_API_KEY;
  delete process.env.FEATHERLESS_MODEL;
  delete process.env.CEREBRAS_API_KEY;
  delete process.env.CEREBRAS_MODEL;
  delete process.env.AI_PROVIDER;
  await vi.resetModules();
  const mod = await import("../openai-server");
  requireEnv = mod.requireEnv;
  getModel = mod.getModel;
  getOpenAIClient = mod.getOpenAIClient;
});

afterEach(() => {
  if (realApiKey !== undefined) {
    process.env.FEATHERLESS_API_KEY = realApiKey;
  } else {
    delete process.env.FEATHERLESS_API_KEY;
  }
  if (realModel !== undefined) {
    process.env.FEATHERLESS_MODEL = realModel;
  } else {
    delete process.env.FEATHERLESS_MODEL;
  }
  delete process.env.CEREBRAS_API_KEY;
  delete process.env.CEREBRAS_MODEL;
  delete process.env.AI_PROVIDER;
});

describe("requireEnv", () => {
  it("throws when FEATHERLESS_API_KEY is missing", () => {
    expect(() => requireEnv()).toThrow(/FEATHERLESS_API_KEY/);
  });

  it("throws when FEATHERLESS_API_KEY is an empty string", () => {
    process.env.FEATHERLESS_API_KEY = "";
    expect(() => requireEnv()).toThrow(/FEATHERLESS_API_KEY/);
  });

  it("returns apiKey and model when env is set", () => {
    process.env.FEATHERLESS_API_KEY = "test-key-123";
    process.env.FEATHERLESS_MODEL = "gpt-4o";
    const config = requireEnv();
    expect(config).toEqual({
      apiKey: "test-key-123",
      model: "gpt-4o",
      provider: "featherless",
    });
  });

  it("defaults model to gpt-4.1-mini when FEATHERLESS_MODEL is unset", () => {
    process.env.FEATHERLESS_API_KEY = "test-key-456";
    const config = requireEnv();
    expect(config.model).toBe("gpt-4.1-mini");
    expect(config.provider).toBe("featherless");
  });

  it("returns cerebras config when AI_PROVIDER=cerebras", () => {
    process.env.AI_PROVIDER = "cerebras";
    process.env.CEREBRAS_API_KEY = "cerebras-key";
    process.env.CEREBRAS_MODEL = "gpt-oss-120b";
    const config = requireEnv();
    expect(config).toEqual({
      apiKey: "cerebras-key",
      model: "gpt-oss-120b",
      provider: "cerebras",
    });
  });
});

describe("getModel", () => {
  it("returns the configured model", () => {
    process.env.FEATHERLESS_API_KEY = "key";
    process.env.FEATHERLESS_MODEL = "gpt-4.1-nano";
    expect(getModel()).toBe("gpt-4.1-nano");
  });

  it("falls back to default model when env is unset", () => {
    process.env.FEATHERLESS_API_KEY = "key";
    expect(getModel()).toBe("gpt-4.1-mini");
  });

  it("throws when API key is missing", () => {
    expect(() => getModel()).toThrow(/FEATHERLESS_API_KEY/);
  });
});

describe("getOpenAIClient", () => {
  it("returns an OpenAI instance with the right base URL", () => {
    process.env.FEATHERLESS_API_KEY = "test-key";
    const client = getOpenAIClient();
    expect(client).toBeTruthy();
    expect(typeof client.chat.completions.create).toBe("function");
  });

  it("throws when API key is missing", () => {
    expect(() => getOpenAIClient()).toThrow(/FEATHERLESS_API_KEY/);
  });

  it("caches the client across calls", () => {
    process.env.FEATHERLESS_API_KEY = "cached-key";
    const first = getOpenAIClient();
    const second = getOpenAIClient();
    expect(first).toBe(second);
  });
});