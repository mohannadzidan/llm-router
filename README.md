# LLM Router

You have API keys for OpenAI, Anthropic, Groq, and a few others. Each one has rate limits. Each one goes down sometimes. Each one costs a different amount per token. And every tool you use — Cursor, Continue, opencode, your own scripts — wants to be pointed at exactly one of them.

LLM Router sits in the middle. It looks like a single OpenAI-compatible API to any client, but behind it you can wire up as many providers and keys as you want, organized into named routing profiles. When one key gets throttled, it moves on to the next. When it recovers, it comes back into rotation automatically.

No vendor lock-in. No client reconfiguration. Just a local server you point everything at once and forget about.

---

## The idea

Most people end up managing their LLM keys the same way: manually switching between them when something stops working, keeping a mental model of which key is under which quota, restarting tools when a provider goes down.

This router automates that. You describe what you have in `providers.yaml`, define routing profiles in `routers.yaml`, and the router handles the rest. A profile called `fast` might try `gpt-4o-mini` first, then fall back to a local Ollama model. A profile called `smart` might try `claude-opus-4-5`, then `gpt-4o`. Your client just asks for `fast` or `smart` and never knows the difference.

Rate limit hit? The affected key backs off exponentially and gets skipped until it recovers — starting at 60 seconds, doubling each time, capping at 10 minutes. Everything else keeps working.

---

## Setup

Copy the example config files and fill them in:

```bash
cp providers.example.yaml providers.yaml
cp routers.example.yaml routers.yaml
```

`providers.yaml` is where your API keys live — it's gitignored and never committed. `routers.yaml` defines your named profiles and is yours to commit and version.

Then build and start:

```bash
pnpm build && pnpm start
```

The router starts on port 3000 by default. Point any OpenAI-compatible client at `http://localhost:3000` and use the profile name (e.g. `smart`, `fast`) as the model.

---

## Configuration

### providers.yaml

Each entry is one API key paired with the models you want available under it. To use multiple keys for the same provider, just list the provider twice — each `(key, model)` pair tracks its own throttle state independently.

```yaml
- provider: anthropic
  api_key: sk-ant-...
  models:
    - claude-opus-4-5
    - claude-sonnet-4-5

- provider: openai
  api_key: sk-...
  models:
    - gpt-4o
    - gpt-4o-mini

- provider: openai
  api_key: ollama          # local models work too
  base_url: http://localhost:11434/v1
  models:
    - llama3.2
```

Supported providers: `openai`, `anthropic`, `groq`, `together`, `google`. Any OpenAI-compatible local server (Ollama, LM Studio, vLLM) works via the `base_url` field on an `openai` entry.

### routers.yaml

Each router has a name — this is what clients send as the `model` field — and an ordered list of `provider:model` references. The router tries them left to right, skipping anything currently throttled.

```yaml
- name: smart
  models:
    - anthropic:claude-opus-4-5
    - openai:gpt-4o

- name: fast
  models:
    - openai:gpt-4o-mini
    - openai:llama3.2
```

If a reference matches multiple provider entries (same provider and model string, different keys), all matching instances are expanded at that position. This means you can spread load across keys just by listing the same model under multiple entries — no special syntax needed.

### .env

```
PORT=3000
LOG_LEVEL=info
LOG_FORMAT=pretty   # or "json" for structured output
```

---

## How it behaves

- Any `Authorization: Bearer` token is accepted — no router-level auth, it's local
- `GET /v1/models` returns your router names in OpenAI format so clients can discover them
- Streaming responses are forwarded as real-time SSE — no buffering, no added latency
- Tool calling is proxied transparently
- If all models for a router are throttled, clients get a clean `429` with a descriptive message
- If a model name doesn't match any router, clients get a `400` immediately
- Configuration is validated at startup — all errors are reported at once so you can fix everything in one restart
- State is in-memory and resets on restart; there's no database, no persistence layer, nothing to maintain
