


In nature, ants are fault-tolerant routers. When a path is blocked, they don't stop — they instantly reroute and the rest of the colony never notices. That's the only behavior this tool implements, applied to LLM API calls.

## How It Works

The router serves two APIs:

- **OpenAI** (`POST /v1/chat/completions`, `GET /v1/models`), for any OpenAI-compatible client.
- **Anthropic** (`POST /v1/messages`), for Claude Code, including on your Claude subscription.

Configuration is edited in the [dashboard](#dashboard). To start from files instead, write these two before the first run:

**`providers.yaml`** — your inventory of API keys and the models available under each one. Multiple keys for the same provider are defined as separate entries. Each `(key, model)` combination is an independent unit with its own circuit breaker.

**`routers.yaml`** — named routing profiles. Each profile is an ordered list of `provider:model` references. The first model in the list answers. If it fails, or its breaker is open, the next is tried.

```yaml
# providers.yaml
- provider: anthropic
  api_key: ${ANTHROPIC_KEY_1}
  models:
    - claude-opus-4-5

- provider: anthropic
  api_key: ${ANTHROPIC_KEY_2}
  models:
    - claude-opus-4-5

- provider: groq
  api_key: ${GROQ_API_KEY}
  models:
    - llama-3.3-70b-versatile

- provider: openai
  api_key: ollama
  base_url: http://localhost:11434/v1
  models:
    - llama3.2
```

```yaml
# routers.yaml
- name: smart
  models:
    - anthropic:claude-opus-4-5   # tries key1 first, then key2
    - groq:llama-3.3-70b-versatile
    - openai:llama3.2             # local fallback
```

Start the router with `GATEWAY_KEY` set, point an OpenAI-compatible client at `http://localhost:28799/v1` with that key as its API key, and use `smart` as the model name.

```sh
cp .env.example .env   # then fill in GATEWAY_KEY
pnpm install
pnpm dev
```

---

## Quick start

```sh
pnpm install
docker compose up -d --build        # or: pnpm dev
ln -s "$PWD/bin/lrclaude.js" ~/.local/bin/lrclaude   # once
lrclaude
```

`lrclaude` is Claude Code on your subscription, routed through the router. It reads the gateway key, adds the router's models to `/model` and passes your arguments on (`lrclaude --resume`). There is nothing to export, and models you add in the dashboard appear the next time you start it.

The router generates the gateway key on first start, in `data/gateway.key`. `lrclaude --gateway-key` prints it for signing in to the dashboard. Set `LR_URL` if the router isn't at `http://127.0.0.1:28799`, or `LR_DATA_DIR` if its data folder isn't `./data`.

Adding models to `/model` needs Claude Code 2.1.242 or later.

Each model is listed as `model · provider`, so the same model from two providers can be told apart. Fallback chains are listed under their own names.

Claude Code assumes a 1M context window for a model it doesn't know. Set **Context window** on your models in the dashboard, and `lrclaude` passes the smallest one on as `CLAUDE_CODE_MAX_CONTEXT_TOKENS`.

---

## Dashboard

Open `http://127.0.0.1:28799` and sign in with the key from `lrclaude --gateway-key`.

- **Overview:** input, output, cache read and cache write tokens over time and per model.
- **Sessions:** the same figures per Claude Code session, and each session's requests.
- **Configuration:** providers, keys, models and fallback chains. Changes apply without a restart.

Prompts and responses are never recorded.

### Where things are stored

Configuration and usage live in `data/router.db`. Keys are encrypted with `data/secret.key`; if that file is lost, enter the keys again. The first characters of each key (at most 12) are kept readable so you can tell them apart.

The router imports `providers.yaml` and `routers.yaml` the first time it finds them and adds a notice to the top of each. **After that, edits to those files have no effect:** change settings in the dashboard.

### Developing the dashboard

Run the router with `pnpm dev`, then `pnpm dev:dashboard` in a second terminal. `pnpm test`, `pnpm test:dashboard run`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` cover the repository.

---

## Docker

One container runs the router and serves the dashboard.

```sh
docker compose up -d --build
```

Open `http://127.0.0.1:28799`. Set `ROUTER_PORT` to use another port. Data is kept in `./data`, the same folder `pnpm dev` uses, so don't run both at once. The container runs as user 1000, which must be able to write there.

If you have `providers.yaml` and `routers.yaml` that were never imported, start once with:

```sh
docker compose -f docker-compose.yml -f docker-compose.import.yml up --build
```

A model server on your own machine is `host.docker.internal` from inside the container, not `localhost`. On Linux that server must also listen on more than `127.0.0.1`.

---

## Claude Code

The router also serves Anthropic's `POST /v1/messages`, so Claude Code can use it with your Claude subscription. No Anthropic API key and no config files are needed: any `claude-*` model without a router of its own is forwarded unchanged to `api.anthropic.com` with the login Claude Code sends.

```sh
# the router
GATEWAY_KEY=<long random string> pnpm dev

# Claude Code
ANTHROPIC_BASE_URL=http://127.0.0.1:28799 \
ANTHROPIC_CUSTOM_HEADERS="x-gateway-key: <the same string>" \
claude
```

Do not set `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`: either replaces your subscription login.

To fall back to the same model on another platform, define a router named after the model:

```yaml
# providers.yaml
- provider: anthropic-compatible
  name: openrouter
  api_key: ${OPENROUTER_API_KEY}
  base_url: https://openrouter.ai/api
  models: [claude-sonnet-5-5]
  model_map:
    claude-sonnet-5-5: anthropic/claude-sonnet-5.5   # check the platform's own model ID

# routers.yaml
- name: claude-sonnet-5-5
  models:
    - claude-subscription:claude-sonnet-5-5
    - openrouter:claude-sonnet-5-5
```

Fallback requests are billed to that platform. Your Claude login is only ever sent to `api.anthropic.com`.

### Other models in Claude Code

`openai`, `groq`, `together` and `google` targets are translated to and from Anthropic's format. For an OpenAI-compatible endpoint such as NVIDIA's:

```yaml
# providers.yaml
- provider: openai
  name: nvidia
  api_key: ${NVIDIA_API_KEY}
  base_url: https://integrate.api.nvidia.com/v1
  models: [<model id from the provider>]
  max_output_tokens: 8192   # optional, for models that reject Claude Code's large max_tokens

# routers.yaml
- name: nvidia
  models: ["nvidia:<model id from the provider>"]
```

Select it with `/model nvidia`, or start Claude Code with `ANTHROPIC_CUSTOM_MODEL_OPTION=nvidia` to list it in the menu.

Listing such a target after `claude-subscription` in a router makes it a fallback for Claude. Nothing falls back to another model unless a router lists it.

Translation drops what other models cannot use: thinking blocks, prompt-cache markers and server tools such as web search. Token counting is not available for these targets. Claude Code's docs do not support non-Claude models, so expect differences in tool use.

---

## Fallback and Circuit Breaker

Each provider, model and key combination has its own breaker.

| Failure | Action |
|---|---|
| 429 | Open at once, for `retry-after` if given |
| 5xx, 529, timeout, network error | Open after 3 in a row |
| 401, 402, 403, 404 | Open for one hour |
| Any other 4xx | Returned to the client, no fallback |

An open breaker waits 30 seconds, doubling up to 10 minutes, then lets one trial request through. Fallback happens only before any output has reached the client.

On `/v1/messages`, a request with a single target is always sent and the provider's own response is returned. A 401 or 403 from the subscription is returned to Claude Code, which refreshes its login.

---

## Real Use Cases

**Multiple keys, one endpoint.** You have two Alibaba keys and three Groq keys spread across different accounts. Define them all in `providers.yaml`. Create a router that cycles through them in priority order. The one that's available answers. You stop thinking about which key to use.

**Local fallback when the cloud is unavailable.** Traffic goes to Anthropic. If it's throttled or down, requests fall to Groq. If that's also unavailable, a local Ollama instance picks up the work. One config, no manual switching.

**Cost-aware prioritization.** Put cheaper models earlier in a router's list. Requests resolve against the cheaper option by default. Expensive models serve as fallbacks.

**Free-tier drain.** Put models with free quotas first in your router. Paid capacity is used only while they are refusing requests.

---

## Configuration Reference

### `providers.yaml`

| Field | Required | Description |
|---|---|---|
| `provider` | Yes | One of: `openai`, `anthropic`, `groq`, `together`, `google`, `anthropic-compatible` |
| `api_key` | Yes | The key, or `${NAME}` to read it from the environment or `.env` |
| `models` | Yes | List of model identifiers available under this key |
| `base_url` | No | `openai`: overrides the endpoint — use for Ollama, LM Studio, vLLM. Required for `anthropic-compatible` |
| `name` | No | Prefix for router references, instead of the provider type |
| `auth` | No | `anthropic-compatible` only: `bearer` (default) or `x-api-key` |
| `model_map` | No | Router model name to the provider's own model ID |
| `max_output_tokens` | No | Translated providers only: upper limit for `max_tokens` |
| `reasoning_effort` | No | `openai` only: sent with every request |

`base_url` accepts `${NAME}` too. Unknown settings are rejected, so that typos don't pass silently.

> **This file may contain secrets. It is listed in `.gitignore`; keep it that way.**

### `routers.yaml`

| Field | Required | Description |
|---|---|---|
| `name` | Yes | Router name. This is the `model` value clients send |
| `models` | Yes | Ordered list of `provider:model` references |

When a `provider:model` reference matches multiple `providers.yaml` entries (same provider and model, different keys), all matching instances are expanded in sequence at that position. Priority order is determined entirely by list order.

### `.env`

| Variable | Default | Description |
|---|---|---|
| `GATEWAY_KEY` | generated | Password clients must send. Generated in `DATA_DIR/gateway.key` if unset |
| `HOST` | `127.0.0.1` | Address to listen on |
| `PORT` | `28799` | Port to listen on |
| `DATA_DIR` | `data` | Where the database and the key that encrypts your keys are kept |
| `FIRST_OUTPUT_TIMEOUT_MS` | `60000` | Streaming: longest silence from the provider |
| `REQUEST_TIMEOUT_MS` | `600000` | Non-streaming: longest wait for the response |
| `LOG_LEVEL` | `info` | `trace` / `debug` / `info` / `warn` / `error` |
| `LOG_FORMAT` | `pretty` | `pretty` for human-readable output, `json` for structured lines |

---

## API

### `GET /v1/models`

Returns the list of named routers as an OpenAI-compatible model list.

```json
{
  "object": "list",
  "data": [
    { "id": "smart", "object": "model", "created": 1700000000, "owned_by": "llm-router" },
    { "id": "fast",  "object": "model", "created": 1700000000, "owned_by": "llm-router" }
  ]
}
```

### `POST /v1/messages`

Anthropic's Messages API. `model` is a router name, or any `claude-*` model for your subscription. `POST /v1/messages/count_tokens` works for Anthropic-format targets. Errors use Anthropic's shape.

### `POST /v1/chat/completions`

Standard OpenAI chat completions. The `model` field must be the name of a defined router. `temperature`, `max_tokens`, `top_p`, `stop`, `tools`, `tool_choice`, `frequency_penalty`, `presence_penalty` and `seed` are forwarded. Other fields are dropped with a warning.

Streaming (`stream: true`) is fully supported. Responses are forwarded as OpenAI-compatible SSE in real time. Tool calling is proxied transparently.

**Error responses:**

| Condition | Status | Body |
|---|---|---|
| Unknown router name | 400 | `{"error": {"message": "Unknown model: <n>", "type": "invalid_request_error"}}` |
| Every model failed | The last failure's status | `{"error": {"message": "...", "type": "router_error"}}` |
| Every breaker open | 429 or 503, with `retry-after` | `{"error": {"message": "...", "type": "router_error"}}` |
| Mid-stream failure | SSE | `data: {"error": {...}}` then `data: [DONE]` |

---

## Supported Providers

| Provider | `provider` value |
|---|---|
| Anthropic | `anthropic` |
| OpenAI | `openai` |
| Groq | `groq` |
| Together AI | `together` |
| Google Gemini | `google` |
| Ollama / LM Studio / vLLM / NVIDIA | `openai` + `base_url` |
| OpenRouter and other Anthropic-compatible APIs | `anthropic-compatible` + `base_url` (`/v1/messages` only) |
| Your Claude subscription | built in, as `claude-subscription:<model>` (`/v1/messages` only) |

---

## Security Notes

`llm-router` is intended for local use. It listens on `127.0.0.1` by default and is not hardened for public internet exposure.

- Keep `providers.yaml` and `.env` out of version control. Both are in `.gitignore`.
- API keys are never logged. Log entries that reference a key use only its last 4 characters.
- Every request needs the gateway key, in `x-gateway-key`. The OpenAI routes also accept it as a bearer token, so OpenAI clients can use it as their API key.

