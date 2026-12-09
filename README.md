


In nature, ants are fault-tolerant routers. When a path is blocked, they don't stop — they instantly reroute and the rest of the colony never notices. That's the only behavior this tool implements, applied to LLM API calls.

## How It Works

The router exposes a standard OpenAI-compatible API (`POST /v1/chat/completions`, `GET /v1/models`). Clients send requests exactly as they would to OpenAI — same headers, same body shape, same streaming format.

You configure two files:

**`providers.yaml`** — your inventory of API keys and the models available under each one. Multiple keys for the same provider are defined as separate entries. Each `(key, model)` combination is an independent unit with its own throttle state.

**`routers.yaml`** — named routing profiles. Each profile is an ordered list of `provider:model` references. When all models in a profile are available, the first one wins. When the first is throttled, the second is tried. And so on.

```yaml
# providers.yaml
- provider: anthropic
  api_key: sk-ant-key1
  models:
    - claude-opus-4-5

- provider: anthropic
  api_key: sk-ant-key2
  models:
    - claude-opus-4-5

- provider: groq
  api_key: gsk_...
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

Point any OpenAI-compatible client at `http://localhost:3000` and use `smart` as the model name. The router resolves the rest.

---

## Claude Code

The router also serves Anthropic's `POST /v1/messages`, so Claude Code can use it with your Claude subscription. No Anthropic API key and no config files are needed: any `claude-*` model without a router of its own is forwarded unchanged to `api.anthropic.com` with the login Claude Code sends.

```sh
# the router
GATEWAY_KEY=<long random string> pnpm dev

# Claude Code
ANTHROPIC_BASE_URL=http://127.0.0.1:3000 \
ANTHROPIC_CUSTOM_HEADERS="x-gateway-key: <the same string>" \
claude
```

Do not set `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`: either replaces your subscription login.

To fall back to the same model on another platform, define a router named after the model:

```yaml
# providers.yaml
- provider: anthropic-compatible
  name: openrouter
  api_key: sk-or-...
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
  api_key: nvapi-...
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

**Local fallback when the cloud is unavailable.** Production traffic goes to Anthropic. If it's throttled or down, requests fall to Groq. If that's also unavailable, a local Ollama instance picks up the work. One config, no manual switching.


**Cost-aware prioritization.** Put cheaper models earlier in a router's list. Requests resolve against the cheaper option by default. Expensive models serve as fallbacks

**Free-tier drain.** Providers like Groq and Google give generous free daily quotas that reset at UTC midnight. Put those models first in your router. They absorb the bulk of your daily request volume. Paid capacity only activates when free capacity is exhausted.

---

## Configuration Reference

### `providers.yaml`

| Field | Required | Description |
|---|---|---|
| `provider` | Yes | One of: `openai`, `anthropic`, `groq`, `together`, `google`, `anthropic-compatible` |
| `api_key` | Yes | Literal API key value |
| `models` | Yes | List of model identifiers available under this key |
| `base_url` | No | `openai`: overrides the endpoint — use for Ollama, LM Studio, vLLM. Required for `anthropic-compatible` |
| `name` | No | Prefix for router references, instead of the provider type |
| `auth` | No | `anthropic-compatible` only: `bearer` (default) or `x-api-key` |
| `model_map` | No | Router model name to the provider's own model ID |
| `max_output_tokens` | No | Translated providers only: upper limit for `max_tokens` |
| `reasoning_effort` | No | `openai` only: sent with every request |

> **This file contains secrets. Add it to `.gitignore` immediately. It is never committed to version control.**

### `routers.yaml`

| Field | Required | Description |
|---|---|---|
| `name` | Yes | Router name. This is the `model` value clients send |
| `models` | Yes | Ordered list of `provider:model` references |

When a `provider:model` reference matches multiple `providers.yaml` entries (same provider and model, different keys), all matching instances are expanded in sequence at that position. Priority order is determined entirely by list order.

### `.env`

| Variable | Default | Description |
|---|---|---|
| `GATEWAY_KEY` | none, required | Password clients must send |
| `HOST` | `127.0.0.1` | Address to listen on |
| `PORT` | `3000` | Port to listen on |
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
| Ollama / LM Studio / vLLM | `openai` + `base_url` |

---

## Security Notes

`llm-router` is intended for local use. It listens on `127.0.0.1` by default and is not hardened for public internet exposure.

- `providers.yaml` must be gitignored. It contains literal API key values.
- API keys are never logged. Log entries that reference a key use only its last 4 characters.
- Every request needs the gateway key, in `x-gateway-key`. The OpenAI routes also accept it as a bearer token, so OpenAI clients can use it as their API key.

