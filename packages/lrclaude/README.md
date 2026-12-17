# lrclaude

Starts [Claude Code](https://claude.com/claude-code) through a Physar gateway, with the gateway's models in `/model`. It talks to the gateway only over HTTP and never reads its data folder.

## Use

1. In the gateway dashboard, under **Apps**, make an app and a key.
2. Run it:

```sh
ln -s "$PWD/packages/lrclaude/index.js" ~/.local/bin/lrclaude   # once, from the repo
LR_API_KEY=phk_… lrclaude --resume
```

| Variable | Default | |
|---|---|---|
| `LR_API_KEY` | none, required | An app key |
| `LR_URL` | `http://127.0.0.1:28799` | Where the gateway is |

Your arguments go on to `claude`. Models you add in the dashboard appear the next time you start it.

## What it does

It reads `GET /v1/models/metadata` and starts `claude` with:

- **`/model` entries** for your chains and listed models (`--settings`), except `claude-*`, which Claude Code already has. Needs Claude Code 2.1.242 or later. To list a single model, tick **List in the gateway's models** on it in the dashboard; it appears as `model · provider`, and any model can be asked for as `provider:model` (`lrclaude --model nvidia:z-ai/glm-5.3-flash`).
- **A subagent per model** (`--agents`). Claude Code's Agent tool only accepts `sonnet`, `opus`, `haiku` and `fable`, so a chain called `inkling` gives an `inkling-worker` agent: ask for work "on the inkling-worker agent". Pass your own `--agents` to turn this off. To put every subagent on one model: `CLAUDE_CODE_SUBAGENT_MODEL=inkling CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1 lrclaude`.
- **`CLAUDE_CODE_MAX_CONTEXT_TOKENS`**, the smallest `context_window` among those models, because Claude Code assumes 1M for a model it doesn't know. Your own value wins. Set **Context window** on models in the dashboard.
- **`ANTHROPIC_BASE_URL`** and **`x-gateway-key: <LR_API_KEY>`** as a custom header, so your Claude login stays in `Authorization`. `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_MODEL` are removed: each would replace your login or the model choice.

See [Using Physar with Claude Code](../../docs/claude-code.md) for the gateway side.
