# CoreWeave Serverless Inference — OpenClaw provider plugin

An [OpenClaw](https://github.com/openclaw/openclaw) model provider plugin for
**CoreWeave Serverless Inference** (formerly **Weights & Biases Inference**) —
open models served on CoreWeave GPUs through an OpenAI-compatible API.
Authenticate with your existing Weights & Biases account.

Provider id: `coreweave` · Model refs: `coreweave/<vendor>/<model>` (e.g.
`coreweave/moonshotai/Kimi-K2.6`).

## Install

```bash
openclaw plugins install clawhub:@coreweave/serverless-inference
openclaw gateway restart
openclaw plugins inspect coreweave --runtime --json
```

## Setup

Get an API key at [wandb.ai/authorize](https://wandb.ai/authorize), then:

```bash
# Interactive
openclaw onboard --auth-choice coreweave-api-key

# Or via environment variable
export COREWEAVE_API_KEY="your-key"

# Non-interactive
openclaw onboard --non-interactive \
  --auth-choice coreweave-api-key \
  --coreweave-api-key "your-key"
```

Verify:

```bash
openclaw models list --provider coreweave
openclaw agent --model coreweave/moonshotai/Kimi-K2.6 --message "Hello, are you working?"
```

## Project attribution (optional)

CoreWeave Serverless Inference can attribute usage to a specific W&B
team/project via an `openai-project` header. This is **optional** — if you omit
it, W&B uses your default entity and a project named `inference`. Set it only
when you belong to more than one team or want usage attributed to a specific
project:

```json5
{
  plugins: {
    entries: {
      coreweave: {
        config: { project: "my-team/my-project" },
      },
    },
  },
}
```

When `project` is set, OpenClaw attaches `openai-project: team/project` to every
request (chat and model discovery). When unset, no header is sent.

## Config file example

```json5
{
  env: { COREWEAVE_API_KEY: "..." },
  plugins: { entries: { coreweave: { config: { project: "my-team/my-project" } } } },
  agents: { defaults: { model: { primary: "coreweave/moonshotai/Kimi-K2.6" } } },
}
```

## Troubleshooting

- **API key not recognized** — check that `COREWEAVE_API_KEY` is set without printing its value; rotate at
  [wandb.ai/authorize](https://wandb.ai/authorize).
- **Attributing usage to a team/project** — usage attribution is optional; set
  the `project` plugin config to `team/project` if you belong to multiple teams.
- **Connection issues** — the endpoint is `https://api.inference.wandb.ai/v1`;
  ensure your network allows HTTPS to that host.

## Development

```bash
npm install        # installs openclaw (peer) + build/test tooling
npm run typecheck  # tsc --noEmit
npm test           # vitest
npm run build      # tsdown -> dist/index.js (+ .d.ts)
```

## Request attribution

The plugin sends `User-Agent: openclaw-coreweave/<version>` on model discovery and inference requests. This identifies the OpenClaw integration for diagnostics and usage analytics instead of the underlying SDK. The manifest header is generated from `package.json` during version bumps, tests, and builds; no separate version edit is needed. It does not change authentication, project selection, or billing.

## License

MIT — see [MIT license](./LICENSES/MIT.txt).
