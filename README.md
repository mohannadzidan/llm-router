<p align="center"><img src="dashboard/public/logo.png" alt="" width="128" /></p>

# Physar

**One API for all your AI models. Cut a path, it finds another.**

Physar is named after *Physarum polycephalum*, a slime mold with no brain that is remarkably good at routing. Cut one of its paths and it grows another way to the food. Physar does that for LLM API calls: when a model is slow, rate limited or down, the next one answers.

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

`/model` lists your fallback chains under their own names. To list a single model too, edit it in the dashboard and tick **List in the gateway's models**; it appears as `model · provider`. Models are unlisted by default, but can still be asked for as `provider:model` (`lrclaude --model nvidia:z-ai/glm-5.3-flash`).

**Subagents.** Claude Code's Agent tool only accepts `sonnet`, `opus`, `haiku` and `fable` as a model. So `lrclaude` also defines a subagent type for each router model in `/model`, named after it: a chain called `inkling` gives `inkling-worker`. Ask for work "on the inkling-worker agent" rather than "with model inkling". Pass your own `--agents` to turn this off. To put *every* subagent on one model instead:

```bash
CLAUDE_CODE_SUBAGENT_MODEL=inkling CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1 lrclaude
```

Claude Code assumes a 1M context window for a model it doesn't know. Set **Context window** on your models in the dashboard, and `lrclaude` passes the smallest one on as `CLAUDE_CODE_MAX_CONTEXT_TOKENS`.

---

## Dashboard

Open `http://127.0.0.1:28799` and sign in with the key from `lrclaude --gateway-key`.

- **Insights:** requests, error rate, time to first token, speed and cost; how requests ended over time (succeeded, rate limited, timed out, other errors, cancelled); and, for each name clients asked for, which models were tried and which answered.
  - **Models:** error rate, reasons for failure, speed and tokens of each model, for one provider or all.
  - **Providers:** the same across each provider's models.
- **Sessions:** tokens and cost per Claude Code session, and each session's requests.
- **Requests:** every call to a provider, filtered by provider, model and status.
- **Configuration:** providers, keys, models and fallback chains. Changes apply without a restart.

Prompts and responses are not recorded, except the start of those that fail (see **Request details**).

### Forward client headers

For `anthropic` and `anthropic-compatible` providers you can turn on **Forward client headers**. The provider is then told which app is calling (`user-agent`, `x-app`, `x-stainless-*` and the Claude Code session ID), exactly as that app sent them. Logins, cookies and the gateway key are never forwarded. It is off by default.

### Model names and sizes

When you add or import a model, its name in the router is filled in from the provider's ID, such as `glm-5.3-flash` for `z-ai/glm-5.3-flash`; you can change it. The dashboard also looks up its context window (and, for `openai` providers, its reasoning efforts) in the public [models.dev](https://models.dev) catalog. The router downloads the whole catalog at most once a day and sends nothing about your setup. Values for a proxy come from other providers serving a model of the same name, so check them.

### Claude subscription

Under **Configuration**, add a provider of type **Claude subscription (Claude Code)** to name its models, put them in chains, set context windows and see their use. It has no key: Claude Code sends its own login with each request and the router stores nothing, so **use these models only from Claude Code**. The router does not check this: it passes on whatever login a request brings. **Fetch models** lists Anthropic's models from models.dev, which may include some your plan does not. `claude-*` requests reach your subscription whether or not you add it.

Its use counts as $0. Turn on **Estimate at API prices** to see what it would have cost.

The subscription is for your own use. Do not share this gateway so that others use your login.

Each subscription is an adapter in `src/subscriptions/`, which is where another one would go.

## Estimated cost

A model's price in US dollars per million tokens comes from models.dev, so there is nothing to enter for a model it knows. For one it does not know, the model dialog asks for the four prices (0 by default); you can also override a known price, for instance on a proxy that charges differently.

A request is priced when it is recorded, and a later price change does not rewrite it. Requests with no price, or a price of zero, are priced once their model gets one.

Some free tiers, such as NVIDIA's, are listed as $0. To see what the same use would cost when paid for, turn on **Price at market rates** on the provider: it takes the maker's price, or the one most other hosts ask. Requests already recorded at $0 are repriced; turning it off later does not undo that.

These are estimates: long-context price tiers are ignored. A `+` after a total means some requests in it have no price.

The catalog is kept in `data/models-catalog.json`, downloaded again only when it is over a day old and something needs it. If that download fails, the old copy is used.

### Request details

**Requests** lists every call to a provider. Open one to see its URL, the headers sent and received, and for a failure the error and the first 1,000 characters of each body. **Failed requests therefore store part of your prompt.** Logins, keys, cookies and custom header values are masked. The newest 5,000 requests keep these details; the token counts of older ones remain.

Requests the router turns away before calling a provider, such as an unknown model, are not listed.

### Custom headers

A provider can carry headers that are sent with every request to it, including **Fetch models**. They replace headers of the same name, `authorization` among them. They are encrypted in the database, but shown in full to anyone signed in to the dashboard. In `providers.yaml`, use `headers: {Name: value}`.

### Where things are stored

Configuration and usage live in `data/router.db`. Keys are encrypted with `data/secret.key`; if that file is lost, enter the keys again. The first characters of each key (at most 12) are kept readable so you can tell them apart.

The router imports `providers.yaml` and `routers.yaml` the first time it finds them and adds a notice to the top of each. **After that, edits to those files have no effect:** change settings in the dashboard.

### Developing the dashboard

Run the router with `pnpm dev`, then `pnpm dev:dashboard` in a second terminal. `pnpm test`, `pnpm test:dashboard run`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` cover the repository.

`pnpm test:e2e` builds the dashboard and runs the browser tests in `e2e/`. Each test starts its own router on a temporary database with fake providers, so no key is needed and your data is not touched. It uses the installed Google Chrome; without one, run `pnpm exec playwright install chromium` and set `E2E_CHANNEL=chromium`. A failed test leaves a trace to open with `pnpm exec playwright show-trace`.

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
pnpm dev

# Claude Code, with a key made under Apps in the dashboard
ANTHROPIC_BASE_URL=http://127.0.0.1:28799 \
ANTHROPIC_CUSTOM_HEADERS="x-gateway-key: phk_…" \
claude
```

Do not set `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`: either replaces your subscription login, which is why the app key goes in a header here. (`lrclaude` does all of this for you.)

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

A model's thinking is passed on as it streams: as `thinking` blocks on `/v1/messages` (unless the request has `thinking: {"type": "disabled"}`) and as `reasoning_content` on `/v1/chat/completions`. The router removes these blocks again if the conversation later goes to Claude.

Translation drops what other models cannot use: thinking blocks in the history, prompt-cache markers and server tools such as web search. Token counting is not available for these targets. Claude Code's docs do not support non-Claude models, so expect differences in tool use.

---

## Fallback and Circuit Breaker

Each provider, model and key combination has its own breaker.

| Failure | Action |
|### Policies

The router skips a paused model and uses the next one in the chain. A rate limit or a rejected key pauses a model at once. Everything else is set by **policies**, on the provider (**Configuration** → edit the provider) and, to change, switch off or add to them, on a model:

| Policy | Pauses when, or does |
|---|---|
| Failures in a row | so many temporary failures with no success between them (3 by default) |
| Failures in a time window | so many in the last N seconds, successes or not |
| Failure rate | this share of the requests in the window failed |
| Time to first token | a streamed answer has not started in time: the next model is tried, and it counts as a failure |
| Output speed | a streamed answer was slower than this: it is delivered, then counts as a failure |
| Pause length | sets the first pause (10 s by default), which doubles up to the maximum (1 hour) |
| Context limit | the request would fill more than this share (80%) of the model's context window: the model is left out of that request, not paused |

The input's size is estimated before sending, from its length and what the session's earlier requests reported. If no model has room, the one with the largest window is tried anyway.

A request that breaks a policy gets a badge under **Requests**; hover it to read what happened, with the numbers. Under **Configuration**, each model shows its failures in the last minute, its typical time to first token and its output speed, and **Custom** if it differs from its provider.

---|---|
| 429 | Pause at once, for `retry-after` if given |
| 401, 402, 403, 404 | Pause at once |
| 5xx, 529, timeout, network error | Pause when a policy says so |
| Any other 4xx | Returned to the client, no fallback |

A paused model is skipped. When the pause ends, one trial request goes through: if it succeeds the model starts over, and if not it pauses for twice as long. The dashboard counts the wait down under **Configuration** and can reset it. Fallback happens only before any output has reached the client.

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

## Beyond the OpenAI and Anthropic APIs

The two endpoints follow their specs. What follows is what Physar adds on top: how a call is authenticated, metered and grouped.

### Keys: gateway key and app keys

| Key | Where it comes from | What it opens |
|---|---|---|
| **Gateway key** | `data/gateway.key` (`lrclaude --gateway-key` prints it) | The dashboard and its `/api`. **Not** `/v1`: it gets `401`. |
| **App key** (`phk_…`) | Dashboard, **Apps** > an app > **New key** | `/v1/chat/completions`, `/v1/messages` and `/v1/models`. Not `/api`. Sent as `Authorization: Bearer`. |

An app key is shown once, when it is made; only a hash is kept. Revoke a key in the dashboard and it stops working at once. Make one key per deployment or machine, so that you can revoke them one at a time and see what each spent.

**Sending the key.** Like any provider, as a bearer token. This works on every `/v1` route and with any OpenAI or Anthropic SDK:

```bash
curl http://127.0.0.1:28799/v1/chat/completions \
  -H "Authorization: Bearer phk_…" \
  -H "content-type: application/json" \
  -d '{"model": "smart", "messages": [{"role": "user", "content": "hi"}]}'
```

- **OpenAI SDK:** `api_key="phk_…"`, `base_url="http://127.0.0.1:28799/v1"`.
- **Anthropic SDK:** `api_key="phk_…"` (sent as `x-api-key`), `base_url="http://127.0.0.1:28799"`. `Authorization: Bearer` works too.
- **`x-gateway-key: phk_…`** is accepted as well. It is the way to send the key when `Authorization` is taken, see below.
- Keys are recognised by their `phk_` prefix, so `Authorization` can still carry something else: on `/v1/messages` it carries your **Claude login** for the Claude subscription, which is passed to Anthropic. A bearer token that does not start with `phk_` is treated as that login, so use `x-gateway-key` (or `x-api-key`) for the app key in that case. This is what Claude Code does: `ANTHROPIC_CUSTOM_HEADERS="x-gateway-key: phk_…"` (`lrclaude` sets it for you).
- An app key is never forwarded to a provider, wherever it was sent.

| Condition | Status | Error `type` |
|---|---|---|
| Missing, unknown or revoked key | `401` | `authentication_error` |
| The app has used its quota for the period | `429` | `insufficient_quota` |

Both use the body `{"error": {"message": "...", "type": "..."}}`. The `429` has no `retry-after`: it lasts until the reset day or until the quota is raised, so a client should not keep retrying.

### Apps and quotas

An app has a name, a quota in US dollars and a reset day (1 to 28, UTC).

- Spend is the **estimated cost** of its requests since the last reset day at midnight UTC (see [Estimated cost](#estimated-cost)). On the reset day it starts again from zero; there is no carry-over.
- The quota is checked before a request starts and spend is added when it ends. Requests already running are not cut off, so an app can end a little over its quota.
- Requests to a model with no price cost $0, so a quota does not limit them.
- Editing the quota takes effect on the next request, so raising it unblocks an app straight away.
- Deleting an app revokes its keys. Its past requests stay on record, shown by number if the app is gone.
- `/v1/messages/count_tokens` and `/v1/models` do not count against the quota.
- On first start the router makes an app called `lrclaude` ($1000 quota, edit it as you like) with a key in `data/lrclaude.key`, which `lrclaude` uses. If that key is deleted or revoked, a new one is made on the next start.

The dashboard's **Apps** page shows spend against quota, per app and per key. The time-range bar on every other page has an **app** filter, and the **Requests** list has an app column. The filter is also in the URL (`?app=<id>`), and the usage endpoints take it too: `GET /api/requests?app=3`, `/api/usage/summary?app=3`, `/api/usage/sessions?app=3`.

### Sessions: `x-session-id`

Send `x-session-id` to group requests into a session. They then appear as one row in **Sessions**, with their totals and requests listed together.

```bash
curl http://127.0.0.1:28799/v1/chat/completions \
  -H "Authorization: Bearer phk_…" \
  -H "x-session-id: checkout-run-42" \
  -H "content-type: application/json" \
  -d '{"model": "smart", "messages": [{"role": "user", "content": "hi"}]}'
```

- Works on `/v1/chat/completions` and `/v1/messages`. The value is any string; longer than 200 characters is cut.
- If the header is missing, `x-claude-code-session-id` (which Claude Code sends) is used instead. If both are there, `x-session-id` wins.
- Requests with neither are grouped under **No session**.
- Session ids are not scoped to an app: two apps that send the same id share one session row. Filter by app to tell them apart, or put the app's name in the id.
- On `/v1/messages` the id also helps the router judge how large the next prompt will be, so use one id per conversation, not one per request.
- It is recorded for your own accounting only. It is not sent to a provider, unless **Forward client headers** is on for an Anthropic provider, which passes on `x-claude-code-session-id` as before.

### Model names

`model` is a router name (a fallback chain), or `provider:model` to ask for one model directly (for example `nvidia:z-ai/glm-5.3-flash`). Models marked **List in the gateway's models** also appear in `GET /v1/models`. Only `/v1/messages` takes `claude-*` names, which go to your Claude subscription.

---

## API

### `GET /v1/models`

Returns an OpenAI-compatible list of the fallback chains, followed by the models marked as listed, as `provider:model`.

```json
{
  "object": "list",
  "data": [
    { "id": "smart", "object": "model", "created": 1700000000, "owned_by": "physar" },
    { "id": "fast",  "object": "model", "created": 1700000000, "owned_by": "physar" }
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

Physar is intended for local use. It listens on `127.0.0.1` by default and is not hardened for public internet exposure.

- Keep `providers.yaml` and `.env` out of version control. Both are in `.gitignore`.
- API keys are never logged. Log entries that reference a key use only its last 4 characters.
- The gateway key opens the dashboard; app keys call `/v1`, and each is metered. See [Beyond the OpenAI and Anthropic APIs](#beyond-the-openai-and-anthropic-apis).

