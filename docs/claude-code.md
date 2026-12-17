# Using Physar with Claude Code

Claude Code is one client of the gateway, not a special case. The gateway has two optional features for it, described here; everything else about calling the gateway is in the [README](../README.md#beyond-the-openai-and-anthropic-apis).

- **Claude subscription provider:** requests for `claude-*` models go to Anthropic with the login Claude Code sends.
- **`x-claude-code-session-id`:** read as the session id when `x-session-id` is not sent.

[`lrclaude`](../packages/lrclaude/README.md) is a launcher that starts Claude Code through the gateway. It is a separate package that uses only the gateway's HTTP API.

The router also serves Anthropic's `POST /v1/messages`, so Claude Code can use it with your Claude subscription. No Anthropic API key and no config files are needed: any `claude-*` model without a router of its own is forwarded unchanged to `api.anthropic.com` with the login Claude Code sends.

Make an app key in the dashboard under **Apps**, then:

```sh
ANTHROPIC_BASE_URL=http://127.0.0.1:28799 \
ANTHROPIC_CUSTOM_HEADERS="x-gateway-key: phk_…" \
claude
```

Do not set `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`: either replaces your subscription login, which is why the app key goes in a header here. [`lrclaude`](../packages/lrclaude/README.md) does all of this for you, and also adds your models to `/model`.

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
