// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

// CoreWeave Serverless Inference model catalog plus live model discovery.
// Endpoint is still the W&B inference host after the CoreWeave rebrand.
import { createHash } from "node:crypto";
import { COREWEAVE_CATALOG_URL, readCoreweaveCatalog } from "./catalog.js";
import type { ModelDefinitionConfig } from "./model-types.js";
import { createSubsystemLogger } from "openclaw/plugin-sdk/runtime-env";
import {
  fetchWithSsrFGuard,
  ssrfPolicyFromHttpBaseUrlAllowedHostname,
} from "openclaw/plugin-sdk/ssrf-runtime";
import { normalizeOptionalString } from "openclaw/plugin-sdk/string-coerce-runtime";
import manifest from "./openclaw.plugin.json" with { type: "json" };

const log = createSubsystemLogger("coreweave-models");

const catalog = manifest.modelCatalog.providers.coreweave;

/** Base URL for CoreWeave Serverless Inference (OpenAI-compatible). */
export const COREWEAVE_BASE_URL = catalog.baseUrl;
export const COREWEAVE_REQUEST_HEADERS = catalog.headers;
const COREWEAVE_DEFAULT_MODEL_ID = "moonshotai/Kimi-K2.6";
/** Default CoreWeave model ref used for onboarding. */
export const COREWEAVE_DEFAULT_MODEL_REF = `coreweave/${COREWEAVE_DEFAULT_MODEL_ID}`;

const COREWEAVE_DEFAULT_COST = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
};
const COREWEAVE_DISCOVERY_TIMEOUT_MS = 10_000;
const COREWEAVE_DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;
const COREWEAVE_DISCOVERY_MAX_AGE_MS = 60 * 60 * 1000;

/** Credential-free setup and cold-start fallback when public metadata is unavailable. */
export const COREWEAVE_MODEL_CATALOG: ModelDefinitionConfig[] = catalog.models.map((model) => ({
  ...model,
  input: model.input.map((input): "text" | "image" => {
    if (input !== "text" && input !== "image")
      throw new Error(`Unsupported catalog input: ${input}`);
    return input;
  }),
  cost: { ...COREWEAVE_DEFAULT_COST, ...model.cost },
}));

type CoreweaveCatalogEntry = Omit<ModelDefinitionConfig, "cost"> & {
  cost?: ModelDefinitionConfig["cost"];
};

/** Adds CoreWeave provider compat metadata and default cost to one catalog row. */
export function buildCoreweaveModelDefinition(entry: CoreweaveCatalogEntry): ModelDefinitionConfig {
  return {
    ...entry,
    input: [...entry.input],
    cost: { ...(entry.cost ?? COREWEAVE_DEFAULT_COST) },
    compat: {
      supportsUsageInStreaming: false,
      ...entry.compat,
    },
  };
}

interface CoreweaveModelRow {
  id?: unknown;
}

/** Keep account listings scoped without retaining the raw key in the cache. */
export function coreweaveModelRowsCacheKey(params: { apiKey?: string; project?: string }): string {
  return createHash("sha256")
    .update(JSON.stringify([COREWEAVE_BASE_URL, params.apiKey ?? "", params.project ?? ""]))
    .digest("hex");
}

const bundled = new Map(COREWEAVE_MODEL_CATALOG.map((model) => [model.id, model]));

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const { response, release } = await fetchWithSsrFGuard({
    url,
    timeoutMs: COREWEAVE_DISCOVERY_TIMEOUT_MS,
    init: { headers: { Accept: "application/json", ...COREWEAVE_REQUEST_HEADERS, ...headers } },
    capture: false,
    requireHttps: true,
    maxRedirects: 0,
    policy: ssrfPolicyFromHttpBaseUrlAllowedHostname(url),
    auditContext: "coreweave-model-discovery",
  });
  try {
    if (!response.ok) throw new HttpError(response.status);
    return await response.json();
  } finally {
    await release();
  }
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

// Public metadata can be shared. Account listings must stay scoped to the credential and project.
function discoveryCache<T>(label: string) {
  const entries = new Map<string, { time: number; value: T }>();
  const pending = new Map<string, Promise<T | undefined>>();
  return async (key: string, load: () => Promise<T>): Promise<T | undefined> => {
    const cached = entries.get(key);
    if (cached && Date.now() - cached.time < COREWEAVE_DISCOVERY_CACHE_TTL_MS) return cached.value;
    const running = pending.get(key);
    if (running) return running;
    const request = load()
      .then((value) => {
        entries.delete(key);
        if (entries.size >= 100) entries.delete(entries.keys().next().value!);
        entries.set(key, { time: Date.now(), value });
        return value;
      })
      .catch((error) => {
        const status = error instanceof HttpError ? error.status : undefined;
        const transient = !status || status >= 500 || status === 408 || status === 429;
        const stale =
          cached && transient && Date.now() - cached.time < COREWEAVE_DISCOVERY_MAX_AGE_MS;
        if (!stale) entries.delete(key);
        const reason = status ? ` (HTTP ${status})` : "";
        log.warn(
          `${label} refresh failed${reason}${stale ? ", using last successful result" : ""}`,
        );
        return stale ? cached.value : undefined;
      })
      .finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}

const getMetadata = discoveryCache<Map<string, ModelDefinitionConfig>>("CoreWeave metadata");
const getListing = discoveryCache<CoreweaveModelRow[]>("CoreWeave model listing");

export async function discoverCoreweaveModels(
  apiKey?: string,
  project?: string,
): Promise<ModelDefinitionConfig[]> {
  const credential = normalizeOptionalString(apiKey);
  if (!credential) return [];
  const key = coreweaveModelRowsCacheKey({ apiKey: credential, project });
  const [metadata, rows] = await Promise.all([
    getMetadata(COREWEAVE_CATALOG_URL, async () =>
      readCoreweaveCatalog(await fetchJson(COREWEAVE_CATALOG_URL, {})),
    ),
    getListing(key, async () => {
      const body = await fetchJson(`${COREWEAVE_BASE_URL}/models`, {
        Authorization: `Bearer ${credential}`,
        ...(project ? { "openai-project": project } : {}),
      });
      if (!body || typeof body !== "object" || !("data" in body) || !Array.isArray(body.data))
        throw new Error("Invalid CoreWeave model listing");
      if (body.data.length && !body.data.some((row) => normalizeOptionalString(row?.id)))
        throw new Error("No valid CoreWeave model IDs");
      return body.data;
    }),
  ]);
  return mapCoreweaveModelRows(rows ?? [], metadata ?? bundled);
}

export function mapCoreweaveModelRows(
  rows: readonly CoreweaveModelRow[],
  catalog: ReadonlyMap<string, ModelDefinitionConfig> = bundled,
): ModelDefinitionConfig[] {
  const seen = new Set<string>();
  const models: ModelDefinitionConfig[] = [];
  for (const row of rows) {
    const id = normalizeOptionalString(row?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const known = catalog.get(id);
    if (known) models.push(buildCoreweaveModelDefinition(known));
  }
  return models;
}
