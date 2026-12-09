# Tasks: Claude Code support, fallbacks and circuit breaker

A task is done when its checks pass as automated tests (against a fake provider, no real API calls),
`pnpm test` and `tsc --noEmit` pass, and its box is ticked.

## Phase 1: make the current router correct

- [x] **T1. Test harness with a fake provider** (needs: nothing)
  - Fake HTTP provider that can return success, an SSE stream, 429, 5xx, a hang and a mid-stream cut.
  - Check: tests cover current non-streaming success, 429 fallback across two keys, streaming and tool calls.
- [x] **T2. Streaming fallback** (needs: T1)
  - Check: a streaming request whose first key returns 429 is answered by the second key; the first is cooled down.
  - Check: an error after output has started ends the stream with an error and does not retry.
- [x] **T3. Request mapping bugs** (needs: T1)
  - Check: `max_tokens` reaches the provider.
  - Check: an `openai` entry with `base_url` calls `/v1/chat/completions`.
  - Check: array content in `system` and `assistant` messages is converted; invalid tool arguments return 400.
- [x] **T4. Access control and limits** (needs: T1)
  - Check: a request without a valid `x-gateway-key` gets 401.
  - Check: listens on `127.0.0.1` by default; a 10 MB request body is accepted.
- [x] **T5. Safe error logging** (needs: T1)
  - Check: after a provider error, logs hold no prompt text and no API key.

## Phase 2: fallbacks and circuit breaker

- [x] **T6. Split the adapter** (needs: T2, T3)
  - Separate request building, response mapping and stream conversion; remove `as never`.
  - Check: Phase 1 tests pass unchanged.
- [x] **T7. Circuit breaker** (needs: T6)
  - One breaker per provider, model and key; replaces `failureCount` and `throttledUntil`.
  - Check: 429 opens at once and honours `retry-after`.
  - Check: 3 consecutive 5xx, timeout or network failures open it; 401 and 403 open it for a long period.
  - Check: after 30 s one trial request passes; success closes, failure doubles the wait up to 10 min.
- [x] **T8. Fallback rules, timeouts, cancellation** (needs: T7)
  - Check: 400 is returned to the client without fallback.
  - Check: a hung provider times out and the next one answers.
  - Check: a client disconnect aborts the provider call.
  - Check: when all fail, the status reflects the real cause, not always 429.

## Phase 3: Claude Code on the subscription

- [x] **T9. `/v1/messages` passthrough for Claude** (needs: T4, T8)
  - Includes `/v1/messages/count_tokens`. Raw forwarding, no AI SDK.
  - Check: body, `Authorization`, `anthropic-version` and `anthropic-beta` arrive unchanged; `x-gateway-key` is removed.
  - Check: SSE, error bodies and rate-limit headers come back unchanged.
  - Check: the subscription token is never sent to any host except `api.anthropic.com` (tests replace this host).
- [x] **T9b. Passthrough to Anthropic-compatible providers (e.g. OpenRouter)** (needs: T9)
  - Per provider: `base_url`, auth header style and a model name mapping.
  - Check: the provider receives its own key and never the subscription token or `x-gateway-key`.
  - Check: a route falls back from the subscription to the same Claude model on this provider after a 429.
- [x] **T10. End-to-end with Claude Code** (needs: T9)
  - Manual check: a session with file edits and tool calls works through the router on the subscription.
  - Manual check: after a few turns, responses report high `cache_read_input_tokens`, as without the router.

## Phase 4: other models from Claude Code

- [x] **T11. Translate non-streaming Anthropic requests** (needs: T9)
  - First provider to try for real: NVIDIA's hosted API (OpenAI format).
  - Check: system prompt, images, tool calls and tool results round-trip; Claude-only fields are dropped.
- [x] **T12. Translate streaming** (needs: T11)
  - Check: text and tool calls produce a valid Anthropic event sequence ending in `message_stop`.
- [x] **T13. Opt-in fallback from Claude to non-Claude models** (needs: T12)
  - Check: off by default; when on, a 429 from Claude is answered by the fallback model.
  - Check: Claude thinking blocks are removed before sending to another model.

## Later cleanup

- [ ] **T14. Config validation with a schema, `${ENV_VAR}` keys, single provider list and logger** (needs: T1)
- [ ] **T15. README update** (needs: T13)
