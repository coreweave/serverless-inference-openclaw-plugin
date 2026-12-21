// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

import { expect, it, vi } from "vitest";
import {
  readConfigFileSnapshotForWrite,
  replaceConfigFile,
} from "openclaw/plugin-sdk/config-mutation";
import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import type { ModelProviderConfig } from "./model-types.js";
import generated from "./catalog-0.1.3.json" with { type: "json" };
import { migrateCatalog, planCatalogMigration } from "./migrate-catalog.js";

vi.mock("openclaw/plugin-sdk/config-mutation", () => ({
  readConfigFileSnapshotForWrite: vi.fn(),
  replaceConfigFile: vi.fn(),
}));

const provider: ModelProviderConfig = {
  baseUrl: "https://api.inference.wandb.ai/v1",
  api: "openai-completions",
  headers: { "User-Agent": "openclaw-coreweave/0.1.3", "openai-project": "team/project" },
  apiKey: "${FORGE_API_KEY}",
  models: generated as ModelProviderConfig["models"],
};

function config(overrides: Partial<ModelProviderConfig> = {}): OpenClawConfig {
  return {
    models: { mode: "merge", providers: { coreweave: { ...provider, ...overrides } } },
    agents: { defaults: { models: { "coreweave/moonshotai/Kimi-K2.6": { alias: "My Kimi" } } } },
  };
}

it("preserves modified rows, custom models and unrelated settings on an upgrade", () => {
  const [first, second, ...rest] = provider.models;
  const keep = [
    { ...first!, name: "My label" },
    { ...second!, cost: { ...second!.cost, input: 0 } },
    { ...first!, id: "local/extra" },
  ];
  const cfg = config({ models: [...keep, ...rest] });
  const before = structuredClone(cfg);
  const plan = planCatalogMigration(cfg)!;
  expect(cfg).toEqual(before);
  expect(plan.config).toEqual(config({ models: keep }));
  expect(planCatalogMigration(plan.config)).toBeUndefined();
});

it.each<ModelProviderConfig["headers"]>([undefined, {}, { "openai-project": "team/project" }])(
  "migrates the v0.1.2 catalog without a User-Agent (headers %j)",
  (headers) => {
    expect(planCatalogMigration(config({ headers }))).toEqual({
      count: generated.length,
      config: config({ headers, models: [] }),
    });
  },
);

it("leaves curated lists, replace mode and other endpoints or clients alone", () => {
  const replace = config();
  replace.models!.mode = "replace";
  for (const cfg of [
    replace,
    config({ models: provider.models.slice(1) }),
    config({ headers: undefined, models: provider.models.slice(1) }),
    config({ baseUrl: "https://example.org" }),
    config({ headers: { "User-Agent": "other-client" } }),
    config({ headers: { "user-agent": "other-client" } }),
    {},
  ]) {
    expect(planCatalogMigration(cfg)).toBeUndefined();
  }
});

it("previews without writing and applies only to the checked source snapshot", async () => {
  const snapshot = { valid: true, hash: "original", sourceConfig: config() };
  vi.mocked(readConfigFileSnapshotForWrite).mockResolvedValue({
    snapshot,
    writeOptions: {},
  } as Awaited<ReturnType<typeof readConfigFileSnapshotForWrite>>);
  await migrateCatalog();
  expect(replaceConfigFile).not.toHaveBeenCalled();
  await migrateCatalog(true);
  expect(replaceConfigFile).toHaveBeenCalledWith(
    expect.objectContaining({
      snapshot,
      baseHash: snapshot.hash,
      sourceConfig: config({ models: [] }),
    }),
  );
});
