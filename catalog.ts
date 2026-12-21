// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

import type { ModelDefinitionConfig } from "./model-types.js";

export const COREWEAVE_CATALOG_URL = "https://trace.wandb.ai/inference/modelsdev/models";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isTokenLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// Copy only model metadata. The plugin owns the inference endpoint and headers.
function readModel(id: string, row: Record<string, unknown>): ModelDefinitionConfig | undefined {
  if (typeof row.name !== "string" || !row.name.trim()) return;
  const { modalities, cost, limit: limits, reasoning, tool_call: tools } = row;
  if (
    typeof reasoning !== "boolean" ||
    !record(modalities) ||
    !Array.isArray(modalities.input) ||
    !modalities.input.includes("text") ||
    !Array.isArray(modalities.output) ||
    !modalities.output.includes("text") ||
    !record(limits) ||
    !isTokenLimit(limits.context) ||
    !isTokenLimit(limits.output) ||
    !record(cost) ||
    !isRate(cost.input) ||
    !isRate(cost.output) ||
    (cost.cache_read !== undefined && !isRate(cost.cache_read)) ||
    (cost.cache_write !== undefined && !isRate(cost.cache_write))
  )
    return;
  return {
    id,
    name: row.name.trim(),
    reasoning,
    input: modalities.input.includes("image") ? ["text", "image"] : ["text"],
    contextWindow: limits.context,
    maxTokens: limits.output,
    cost: {
      input: cost.input,
      output: cost.output,
      cacheRead: cost.cache_read ?? 0,
      cacheWrite: cost.cache_write ?? 0,
    },
    ...(typeof tools === "boolean" ? { compat: { supportsTools: tools } } : {}),
  };
}

export function readCoreweaveCatalog(body: unknown): Map<string, ModelDefinitionConfig> {
  const provider = record(body) && body.coreweave;
  if (!record(provider) || provider.id !== "coreweave" || !record(provider.models))
    throw new Error("Invalid CoreWeave metadata feed");
  const catalog = new Map<string, ModelDefinitionConfig>();
  let valid = false;
  for (const [id, row] of Object.entries(provider.models)) {
    if (!id.trim() || !record(row) || row.id !== id) continue;
    if (row.status === "deprecated" || row.status === "retired") {
      valid = true;
      continue;
    }
    if (row.status !== undefined && row.status !== "alpha" && row.status !== "beta") continue;
    const model = readModel(id, row);
    if (model) {
      valid = true;
      catalog.set(id, model);
    }
  }
  if (!valid) throw new Error("No valid CoreWeave metadata");
  return catalog;
}
