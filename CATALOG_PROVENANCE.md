# Catalog provenance

The authenticated [model listing](https://api.inference.wandb.ai/v1/models)
determines which IDs the plugin can discover for a key and project. The public
[CoreWeave feed](https://trace.wandb.ai/inference/modelsdev/models) supplies
metadata from `coreweave.models` only. Entries must have matching IDs, text
input and output, a name, reasoning support information, valid token limits
and prices. Discovery omits deprecated and retired models. The plugin owns
the API URL, request headers and streaming compatibility.

`limit.context` maps to `contextWindow` and `limit.output` to `maxTokens`.
Image input and tool support come from `modalities.input` and `tool_call`.
Prices are USD per million tokens. Missing cache rates default to zero for
OpenClaw cost estimates.

## Bundled snapshot

On 2026-12-19 UTC the public feed returned 26 entries. The manifest contains
the 24 active models. The two marked deprecated were DeepSeek V3.1 and
Nemotron 3 Ultra. The feed response SHA-256 was
`e748bb273fb2215b421e8717bcb29023228192e2d07195df022b2fae1cf63520`.

When refreshing the offline snapshot, check the feed and the
[model lifecycle](https://docs.coreweave.com/products/inference/serverless/lifecycle).
Keep `catalog-0.1.3.json` frozen. It records the 20 definitions written by
the October 7 catalog after onboarding applied its default cost and streaming
settings. The upgrade command uses it to distinguish generated entries from
user edits.

## Previous retirements

Nine models reached their published retirement date of 2026-10-05 and were removed from the manifest and README:

| Retired model | Recommended replacement |
| --- | --- |
| `deepseek-ai/DeepSeek-V4-Flash` | `deepseek-ai/DeepSeek-V4-Flash-0731` |
| `deepseek-ai/DeepSeek-V4-Pro` | `deepseek-ai/DeepSeek-V4-Pro-0813` |
| `ibm-granite/granite-4.1-8b` | `ibm-granite/granite-4.2-8b` |
| `JetBrains/Mellum2-12B-A2.5B-Instruct` | `ibm-granite/granite-4.2-8b` |
| `meta-llama/Llama-3.1-70B-Instruct` | `meta-llama/Llama-3.3-70B-Instruct` |
| `OpenPipe/Qwen3-14B-Instruct` | `Qwen/Qwen3.8-27B` |
| `Qwen/Qwen3.6-27B` | `Qwen/Qwen3.8-27B` |
| `Qwen/Qwen3.5-35B-A3B` | `Qwen/Qwen3.6-35B-A3B` |
| `Qwen/Qwen3-30B-A3B-Instruct-2507` | `Qwen/Qwen3.6-35B-A3B` |
