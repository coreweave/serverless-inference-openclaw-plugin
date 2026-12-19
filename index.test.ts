// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

// CoreWeave tests cover catalog auth gating and the optional project header.
import { registerSingleProviderPlugin } from "./test-helpers.js";
import type { ModelProviderConfig } from "./model-types.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import plugin from "./index.js";
import manifest from "./openclaw.plugin.json" with { type: "json" };
import packageMetadata from "./package.json" with { type: "json" };
import { resolveEnvApiKey } from "openclaw/plugin-sdk/provider-auth";
import { fetchWithSsrFGuard } from "openclaw/plugin-sdk/ssrf-runtime";
import { COREWEAVE_CATALOG_URL } from "./catalog.js";
import { applyCoreweaveConfig } from "./onboard.js";
import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import type { UnifiedModelCatalogProviderPlugin } from "openclaw/plugin-sdk/plugin-entry";

import {
  discoverCoreweaveModels,
  coreweaveModelRowsCacheKey,
  COREWEAVE_BASE_URL,
  COREWEAVE_DEFAULT_MODEL_REF,
  COREWEAVE_MODEL_CATALOG,
  mapCoreweaveModelRows,
} from "./models.js";

vi.mock("openclaw/plugin-sdk/ssrf-runtime", async (original) => ({
  ...(await original<typeof import("openclaw/plugin-sdk/ssrf-runtime")>()),
  fetchWithSsrFGuard: vi.fn(),
}));

const expectedUserAgent = `openclaw-coreweave/${packageMetadata.version}`;
const guardedFetch = vi.mocked(fetchWithSsrFGuard);
function mockListing(response: Response, release: () => Promise<void> = async () => {}) {
  guardedFetch.mockImplementation(async ({ url }) =>
    url === COREWEAVE_CATALOG_URL
      ? { response: new Response(null, { status: 503 }), finalUrl: url, release: async () => {} }
      : { response: response.clone(), finalUrl: url, release },
  );
}

beforeEach(() => {
  vi.useRealTimers();
  guardedFetch.mockReset();
  mockListing(Response.json({ data: [{ id: COREWEAVE_MODEL_CATALOG[0]!.id }] }));
});

type CatalogCtx = {
  config: unknown;
  resolveProviderApiKey: () => { apiKey: string | undefined; discoveryApiKey?: string };
};

// ProviderCatalogResult is a union; narrow to the single-provider variant.
function readProvider(result: unknown) {
  return result && typeof result === "object" && "provider" in result
    ? (result as { provider: ModelProviderConfig }).provider
    : null;
}

async function runLiveCatalog(ctx: CatalogCtx): Promise<ModelProviderConfig | null> {
  const registered = await registerSingleProviderPlugin(plugin);
  return readProvider(await registered.catalog?.run(ctx as never));
}

describe("coreweave provider plugin", () => {
  it("does not reintroduce a retired or unknown model from live discovery", () => {
    const models = mapCoreweaveModelRows([
      { id: "Qwen/Qwen3-235B-A22B-Instruct-2507" },
      { id: "unverified/new-model" },
      { id: "MiniMaxAI/MiniMax-M3" },
      { id: "MiniMaxAI/MiniMax-M3" },
    ]);
    expect(models.map((model) => model.id)).toEqual(["MiniMaxAI/MiniMax-M3"]);
    expect(models[0]).toMatchObject({
      input: ["text", "image"],
      contextWindow: 262144,
      maxTokens: 262144,
      cost: { input: 0.23, output: 0.96, cacheRead: 0.05 },
    });
    expect(mapCoreweaveModelRows([{ id: "unverified/only-model" }])).toEqual([]);
  });

  it("discovers DeepSeek V4.1 Flash and Gemma 4 26B A4B with verified metadata", () => {
    const models = mapCoreweaveModelRows([
      { id: "deepseek-ai/DeepSeek-V4.1-Flash" },
      { id: "google/gemma-4-26B-A4B-it" },
      { id: "Qwen/Qwen3-235B-A22B-Instruct-2507" },
      { id: "deepseek-ai/DeepSeek-V4.1-Flash" },
    ]);
    expect(models).toHaveLength(2);
    expect(models[0]).toMatchObject({
      id: "deepseek-ai/DeepSeek-V4.1-Flash",
      name: "DeepSeek: DeepSeek V4.1 Flash",
      reasoning: true,
      input: ["text", "image"],
      contextWindow: 1048576,
      maxTokens: 1048576,
      cost: { input: 0.13, output: 0.59, cacheRead: 0.002 },
      compat: { supportsUsageInStreaming: false },
    });
    expect(models[1]).toMatchObject({
      id: "google/gemma-4-26B-A4B-it",
      name: "Google: Gemma 4 26B A4B",
      reasoning: true,
      input: ["text", "image"],
      contextWindow: 262144,
      maxTokens: 262144,
      cost: { input: 0.1, output: 0.3, cacheRead: 0.05 },
      compat: { supportsUsageInStreaming: false },
    });
  });

  it("returns null catalog when no API key is available", async () => {
    const provider = await runLiveCatalog({
      config: {},
      resolveProviderApiKey: () => ({ apiKey: undefined }),
    });
    expect(provider).toBeNull();
  });

  it("uses the discovery secret for the listing and preserves the provider key reference", async () => {
    const provider = await runLiveCatalog({
      config: {},
      resolveProviderApiKey: () => ({ apiKey: "profile-marker", discoveryApiKey: "test-key" }),
    });
    expect(provider?.baseUrl).toBe(COREWEAVE_BASE_URL);
    expect(provider?.apiKey).toBe("profile-marker");
    expect(provider?.models.map((row) => row.id)).toEqual([COREWEAVE_MODEL_CATALOG[0]!.id]);
    expect(guardedFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${COREWEAVE_BASE_URL}/models`,
        init: { headers: expect.objectContaining({ Authorization: "Bearer test-key" }) },
      }),
    );
    expect(provider?.headers).toEqual({ "User-Agent": expectedUserAgent });
  });

  it("attaches the openai-project header when the plugin project config is set", async () => {
    const provider = await runLiveCatalog({
      config: {
        plugins: {
          entries: { coreweave: { config: { project: "my-team/my-project" } } },
        },
      },
      resolveProviderApiKey: () => ({ apiKey: "test-key" }),
    });
    expect(provider?.headers).toEqual({
      "User-Agent": expectedUserAgent,
      "openai-project": "my-team/my-project",
    });
  });

  it("keeps the default model ref pointing at a real catalog row", () => {
    const defaultId = COREWEAVE_DEFAULT_MODEL_REF.replace(/^coreweave\//, "");
    expect(COREWEAVE_MODEL_CATALOG.some((m) => m.id === defaultId)).toBe(true);
  });

  it("excludes deprecated and retired models from the snapshot", () => {
    const retiredIds = [
      "deepseek-ai/DeepSeek-V3.1",
      "nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B",
      "deepseek-ai/DeepSeek-V4-Flash",
      "deepseek-ai/DeepSeek-V4-Pro",
      "ibm-granite/granite-4.1-8b",
      "JetBrains/Mellum2-12B-A2.5B-Instruct",
      "meta-llama/Llama-3.1-70B-Instruct",
      "OpenPipe/Qwen3-14B-Instruct",
      "Qwen/Qwen3.6-27B",
      "Qwen/Qwen3.5-35B-A3B",
      "Qwen/Qwen3-30B-A3B-Instruct-2507",
    ];
    const catalogIds = new Set(COREWEAVE_MODEL_CATALOG.map((model) => model.id));

    expect(retiredIds.filter((id) => catalogIds.has(id))).toEqual([]);
  });

  it("exposes a static catalog for credential-free discovery", async () => {
    const registered = await registerSingleProviderPlugin(plugin);
    const provider = readProvider(await registered.staticCatalog?.run({ config: {} } as never));
    expect(provider?.models?.length ?? 0).toBeGreaterThan(0);
    expect(provider?.headers).toEqual({ "User-Agent": expectedUserAgent });
  });

  it("scopes the discovery cache by credential and project", () => {
    const keyA = coreweaveModelRowsCacheKey({
      apiKey: "key-a",
      project: "team/p1",
    });
    // Different credential and different project must not reuse a cached row set.
    expect(coreweaveModelRowsCacheKey({ apiKey: "key-b", project: "team/p1" })).not.toEqual(keyA);
    expect(coreweaveModelRowsCacheKey({ apiKey: "key-a", project: "team/p2" })).not.toEqual(keyA);
    // Distinct credentials must not collapse onto a shared anon/auth marker.
    expect(coreweaveModelRowsCacheKey({})).not.toEqual(
      coreweaveModelRowsCacheKey({ apiKey: "key-a" }),
    );
    // Identical inputs are stable so the TTL cache still hits.
    expect(coreweaveModelRowsCacheKey({ apiKey: "key-a", project: "team/p1" })).toEqual(keyA);
  });
});

describe("public SDK migration", () => {
  it("preserves custom models, credentials, project headers, aliases and primary model during setup", () => {
    const custom = { ...COREWEAVE_MODEL_CATALOG[0]!, name: "Custom label" };
    const cfg: OpenClawConfig = {
      models: {
        mode: "replace",
        providers: {
          coreweave: {
            baseUrl: COREWEAVE_BASE_URL,
            apiKey: "saved-key",
            headers: { "openai-project": "team/project" },
            models: [custom],
          },
        },
      },
      agents: {
        defaults: {
          model: { primary: "other/model", fallbacks: ["other/fallback"] },
          models: {
            [COREWEAVE_DEFAULT_MODEL_REF]: { alias: "My alias" },
            "other/model": { alias: "Other" },
          },
        },
      },
    };
    const before = structuredClone(cfg);
    const next = applyCoreweaveConfig(cfg);
    expect(cfg).toEqual(before);
    expect(next.agents).toEqual(cfg.agents);
    expect(next.models?.mode).toBe("replace");
    expect(next.models?.providers?.coreweave).toMatchObject({
      apiKey: "saved-key",
      headers: { "openai-project": "team/project", "User-Agent": expectedUserAgent },
    });
    expect(next.models?.providers?.coreweave?.models).toEqual([custom]);
    expect(applyCoreweaveConfig(next)).toEqual(next);
    const fresh = applyCoreweaveConfig({});
    expect(fresh.agents?.defaults?.model).toEqual({ primary: COREWEAVE_DEFAULT_MODEL_REF });
    expect(fresh.agents?.defaults?.models).toBeUndefined();
    expect(fresh.models?.providers?.coreweave?.models).toEqual([]);
  });

  it("advertises both environment variables and the Forge key label", async () => {
    const provider = await registerSingleProviderPlugin(plugin);
    expect(provider.envVars).toEqual(["FORGE_API_KEY", "COREWEAVE_API_KEY"]);
    expect(manifest.setup.providers[0]?.envVars).toEqual(provider.envVars);
    expect(manifest.providerAuthChoices[0]).toMatchObject({
      choiceLabel: "Forge API key",
      cliDescription: "Forge API key",
    });
    expect(provider.auth[0]).toMatchObject({
      id: "api-key",
      kind: "api_key",
      label: "Forge API key",
      wizard: { choiceId: "coreweave-api-key", choiceLabel: "Forge API key", groupId: "coreweave" },
    });
  });

  it.each([
    [undefined, undefined, undefined],
    ["forge-test", undefined, "forge-test"],
    ["forge-test", "legacy-test", "forge-test"],
    [undefined, "legacy-test", "legacy-test"],
    ["", "legacy-test", "legacy-test"],
    ["   ", "legacy-test", "legacy-test"],
  ])("resolves the first usable key declared by the manifest (case %#)", (forge, legacy, expected) => {
    const env = { FORGE_API_KEY: forge, COREWEAVE_API_KEY: legacy };
    const result = resolveEnvApiKey("coreweave", env, {
      candidateMap: { coreweave: manifest.setup.providers[0]!.envVars },
      aliasMap: {},
      authEvidenceMap: {},
    });
    expect(result?.apiKey).toBe(expected);
  });

  it.each([
    ["ref", "flag-test"],
    ["ref", undefined],
    ["plaintext", "flag-test"],
  ] as const)("passes the CLI key through to OpenClaw in %s mode (case %#)", async (mode, flag) => {
    const provider = await registerSingleProviderPlugin(plugin);
    const auth = provider.auth[0]!;
    const resolveApiKey = vi.fn().mockResolvedValue(null);
    const ctx = { opts: { coreweaveApiKey: flag, secretInputMode: mode }, resolveApiKey };
    await auth.validateNonInteractive!(ctx as never);
    await auth.runNonInteractive!(ctx as never);
    const input = {
      provider: "coreweave",
      flagName: "--coreweave-api-key",
      envVar: "FORGE_API_KEY",
      flagValue: flag,
    };
    expect(resolveApiKey.mock.calls).toEqual([[input], [input]]);
  });

  it("captures a supplied API key through the real public auth helper", async () => {
    const provider = await registerSingleProviderPlugin(plugin);
    const note = vi.fn().mockResolvedValue(undefined);
    const result = await provider.auth[0]!.run({
      config: {},
      opts: { coreweaveApiKey: "test-auth-key" },
      env: {},
      secretInputMode: "plaintext",
      allowSecretRefPrompt: false,
      prompter: { note },
    } as never);
    expect(result.profiles).toEqual([
      {
        profileId: "coreweave:default",
        credential: {
          type: "api_key",
          provider: "coreweave",
          key: "test-auth-key",
        },
      },
    ]);
    expect(result.defaultModel).toBe(COREWEAVE_DEFAULT_MODEL_REF);
    expect(result.configPatch?.models?.providers?.coreweave?.models).toEqual([]);
  });

  it("registers static and authenticated unified catalogs without changing model labels", async () => {
    let catalog: UnifiedModelCatalogProviderPlugin | undefined;
    plugin.register?.({
      registerCli() {},
      registerProvider() {},
      registerModelCatalogProvider(value: UnifiedModelCatalogProviderPlugin) {
        catalog = value;
      },
    } as never);
    const rows = await catalog!.staticCatalog!({} as never);
    expect(rows).toHaveLength(COREWEAVE_MODEL_CATALOG.length);
    expect(rows?.[0]).toMatchObject({
      kind: "text",
      provider: "coreweave",
      model: COREWEAVE_MODEL_CATALOG[0]!.id,
      label: COREWEAVE_MODEL_CATALOG[0]!.name,
      source: "static",
    });
    expect(
      await catalog!.liveCatalog!({
        config: {},
        resolveProviderApiKey: () => ({}),
      } as never),
    ).toEqual([]);
    const live = await catalog!.liveCatalog!({
      config: {},
      resolveProviderApiKey: () => ({ apiKey: "unified-test" }),
    } as never);
    expect(live?.[0]).toMatchObject({
      source: "live",
      model: COREWEAVE_MODEL_CATALOG[0]!.id,
    });
  });

  it("sends scoped credentials, releases the response, and isolates expiring cache entries", async () => {
    vi.useFakeTimers();
    const release = vi.fn().mockResolvedValue(undefined);
    mockListing(Response.json({ data: [{ id: "MiniMaxAI/MiniMax-M3" }] }), release);
    expect(await discoverCoreweaveModels("cache-key", "team/one")).toHaveLength(1);
    expect(guardedFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutMs: 10000,
        policy: expect.any(Object),
        init: {
          headers: {
            Accept: "application/json",
            "User-Agent": expectedUserAgent,
            Authorization: "Bearer cache-key",
            "openai-project": "team/one",
          },
        },
      }),
    );
    expect(release).toHaveBeenCalledTimes(1);
    await discoverCoreweaveModels("cache-key", "team/one");
    expect(release).toHaveBeenCalledTimes(1);
    await discoverCoreweaveModels("different-key", "team/one");
    await discoverCoreweaveModels("cache-key", "team/two");
    expect(release).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    await discoverCoreweaveModels("cache-key", "team/one");
    expect(release).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });

  it.each([new Response(null, { status: 401 }), new Response("bad json")])(
    "retries a failed scoped listing without treating all bundled IDs as available",
    async (response) => {
      const release = vi.fn().mockResolvedValue(undefined);
      mockListing(response, release);
      expect(await discoverCoreweaveModels("failure-key")).toEqual([]);
      expect(await discoverCoreweaveModels("failure-key")).toEqual([]);
      expect(release).toHaveBeenCalledTimes(2);
    },
  );

  it("caches an authoritative empty listing", async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    mockListing(Response.json({ data: [] }), release);
    expect(await discoverCoreweaveModels("empty-key")).toEqual([]);
    expect(await discoverCoreweaveModels("empty-key")).toEqual([]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("does not infer access when the scoped request times out", async () => {
    guardedFetch.mockRejectedValue(new Error("request timeout"));
    expect(await discoverCoreweaveModels("timeout-key")).toEqual([]);
  });
});
