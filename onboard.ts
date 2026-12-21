// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

// CoreWeave onboarding config helpers for API-key setup.
import type { OpenClawConfig } from "openclaw/plugin-sdk/config-contracts";
import {
  COREWEAVE_DEFAULT_MODEL_REF,
  COREWEAVE_BASE_URL,
  COREWEAVE_REQUEST_HEADERS,
} from "./models.js";

export { COREWEAVE_DEFAULT_MODEL_REF };

export function applyCoreweaveConfig(cfg: OpenClawConfig): OpenClawConfig {
  const defaults = cfg.agents?.defaults;
  const existing = cfg.models?.providers?.coreweave;
  const primary = typeof defaults?.model === "string" ? defaults.model : defaults?.model?.primary;
  return {
    ...cfg,
    models: {
      ...cfg.models,
      mode: cfg.models?.mode ?? "merge",
      providers: {
        ...cfg.models?.providers,
        coreweave: {
          ...existing,
          baseUrl: COREWEAVE_BASE_URL,
          api: "openai-completions",
          headers: { ...existing?.headers, ...COREWEAVE_REQUEST_HEADERS },
          models: existing?.models ?? [],
        },
      },
    },
    agents: {
      ...cfg.agents,
      defaults: {
        ...defaults,
        model: primary?.trim()
          ? defaults!.model
          : {
              ...(typeof defaults?.model === "object" ? defaults.model : {}),
              primary: COREWEAVE_DEFAULT_MODEL_REF,
            },
      },
    },
  };
}
