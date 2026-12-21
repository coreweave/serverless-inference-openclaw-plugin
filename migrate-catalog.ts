// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

import { isDeepStrictEqual } from "node:util";
import {
  readConfigFileSnapshotForWrite,
  replaceConfigFile,
} from "openclaw/plugin-sdk/config-mutation";
import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import generatedRows from "./catalog-0.1.3.json" with { type: "json" };

// Compare against the historical setup output, never against today's changing prices.
const generated = new Map(generatedRows.map((row) => [row.id, row]));

export function planCatalogMigration(cfg: OpenClawConfig) {
  const provider = cfg.models?.providers?.coreweave;
  const agent = provider?.headers?.["User-Agent"];
  // v0.1.2 wrote no User-Agent and could include only the project scope.
  const legacyHeaders =
    agent === undefined
      ? Object.keys(provider?.headers ?? {}).every((key) => key === "openai-project")
      : typeof agent === "string" && /^openclaw-coreweave\/0\.1\.[0-3]$/.test(agent);
  if (
    !provider ||
    cfg.models?.mode === "replace" ||
    provider.baseUrl !== "https://api.inference.wandb.ai/v1" ||
    provider.api !== "openai-completions" ||
    !legacyHeaders ||
    !Array.isArray(provider.models)
  )
    return;

  // A curated subset may have been deliberately pinned by the user.
  const ids = new Set(provider.models.map((row) => row.id));
  if (!generatedRows.every((row) => ids.has(row.id))) return;
  const models = provider.models.filter((row) => !isDeepStrictEqual(row, generated.get(row.id)));
  const count = provider.models.length - models.length;
  if (!count) return;
  return {
    config: {
      ...cfg,
      models: {
        ...cfg.models,
        providers: { ...cfg.models?.providers, coreweave: { ...provider, models } },
      },
    },
    count,
  };
}

export async function migrateCatalog(apply = false) {
  const { snapshot, writeOptions } = await readConfigFileSnapshotForWrite();
  if (!snapshot.valid || !snapshot.hash)
    throw new Error("Cannot migrate an invalid OpenClaw config.");
  const plan = planCatalogMigration(snapshot.sourceConfig);
  if (!plan) {
    console.log("No generated CoreWeave catalog found. Config unchanged.");
    return;
  }
  if (!apply) {
    console.log(
      `Would remove ${plan.count} generated CoreWeave model definitions. Run again with --apply to confirm.`,
    );
    return;
  }
  await replaceConfigFile({
    snapshot,
    sourceConfig: plan.config,
    baseHash: snapshot.hash,
    // On small profiles the generated catalog can exceed half the file.
    writeOptions: { ...writeOptions, allowConfigSizeDrop: true },
    afterWrite: { mode: "auto" },
  });
  console.log(
    `Removed ${plan.count} generated CoreWeave model definitions. Discovery can now refresh them.`,
  );
}
