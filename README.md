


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
| `provider` | Yes | One of: `openai`, `anthropic`, `groq`, `together`, `google` |
| `api_key` | Yes | Literal API key value |
| `models` | Yes | List of model identifiers available under this key |
| `base_url` | No | `openai` only. Overrides the endpoint — use for Ollama, LM Studio, vLLM |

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
| `PORT` | `3000` | Port to listen on |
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

Standard OpenAI chat completions. The `model` field must be the name of a defined router. All other fields are forwarded to the underlying provider.

Streaming (`stream: true`) is fully supported. Responses are forwarded as OpenAI-compatible SSE in real time. Tool calling is proxied transparently.

**Error responses:**

| Condition | Status | Body |
|---|---|---|
| Unknown router name | 400 | `{"error": {"message": "Unknown model: <n>", "type": "invalid_request_error"}}` |
| All models throttled | 429 | `{"error": {"message": "All models for router '<n>' are currently throttled.", "type": "router_error"}}` |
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

`llm-router` is intended for local use. It binds to a configurable port and is not hardened for public internet exposure.

- `providers.yaml` must be gitignored. It contains literal API key values.
- API keys are never logged. Log entries that reference a key use only its last 4 characters.
- All incoming `Authorization` headers are accepted and ignored. No router-level authentication is enforced.

