import { safeToolId, ROUTER_SIGNATURE } from './anthropic-request'
import type { Format } from './format'

const messageId = () => `msg_${Math.random().toString(36).slice(2, 14)}`

function usageOf(usage: any) {
  const cached = usage?.inputTokenDetails?.cacheReadTokens ?? 0
  return {
    input_tokens: Math.max(0, (usage?.inputTokens ?? 0) - cached),
    output_tokens: usage?.outputTokens ?? 0,
    cache_read_input_tokens: cached,
  }
}

function stopReason(finishReason: string, usedTools: boolean) {
  if (usedTools) return 'tool_use'
  return finishReason === 'length' ? 'max_tokens' : 'end_turn'
}

/** A model may produce arguments that are not an object; the client then reports the tool error to it. */
const toolInput = (input: unknown) => (input && typeof input === 'object' ? input : {})

export function anthropicFormat(model: string, thinking = true): Format {
  const message = (content: object[], stop_reason: string | null, usage: object) => ({
    id: messageId(),
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason,
    stop_sequence: null,
    usage,
  })

  return {
    response(result, reasoning) {
      const calls = result.toolCalls ?? []
      const content = [
        ...(thinking && reasoning ? [{ type: 'thinking', thinking: reasoning, signature: ROUTER_SIGNATURE }] : []),
        ...(result.text ? [{ type: 'text', text: result.text }] : []),
        ...calls.map((c: any) => ({
          type: 'tool_use',
          id: safeToolId(c.toolCallId),
          name: c.toolName,
          input: toolInput(c.input),
        })),
      ]
      return message(content, stopReason(result.finishReason, calls.length > 0), usageOf(result.usage))
    },

    stream() {
      let index = 0
      let open: 'text' | 'thinking' | undefined
      let usedTools = false

      const close = () => {
        if (!open) return []
        const events: object[] =
          open === 'thinking'
            ? [{ type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: ROUTER_SIGNATURE } }]
            : []
        open = undefined
        events.push({ type: 'content_block_stop', index: index++ })
        return events
      }

      return {
        start: () => [{ type: 'message_start', message: message([], null, usageOf(undefined)) }],

        part(part) {
          switch (part.type) {
            case 'text-delta': {
              const events: object[] = open === 'text' ? [] : close()
              if (!open) {
                open = 'text'
                events.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } })
              }
              events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: part.text } })
              return events
            }
            // Calls are written whole: providers may interleave their pieces, which this format cannot.
            case 'tool-call': {
              const events: object[] = close()
              usedTools = true
              events.push(
                {
                  type: 'content_block_start',
                  index,
                  content_block: { type: 'tool_use', id: safeToolId(part.toolCallId), name: part.toolName, input: {} },
                },
                {
                  type: 'content_block_delta',
                  index,
                  delta: { type: 'input_json_delta', partial_json: JSON.stringify(toolInput(part.input)) },
                },
                { type: 'content_block_stop', index: index++ },
              )
              return events
            }
            case 'reasoning-delta': {
              if (!thinking || !part.text) return [{ type: 'ping' }]
              const events: object[] = open === 'thinking' ? [] : close()
              if (!open) {
                open = 'thinking'
                events.push({
                  type: 'content_block_start',
                  index,
                  content_block: { type: 'thinking', thinking: '', signature: '' },
                })
              }
              events.push({
                type: 'content_block_delta',
                index,
                delta: { type: 'thinking_delta', thinking: part.text },
              })
              return events
            }
            // Nothing to show yet, but the connection must not look idle.
            case 'tool-input-delta':
              return [{ type: 'ping' }]
            case 'finish':
              return [
                ...close(),
                {
                  type: 'message_delta',
                  delta: { stop_reason: stopReason(part.finishReason, usedTools), stop_sequence: null },
                  usage: usageOf(part.totalUsage),
                },
                { type: 'message_stop' },
              ]
            default:
              return []
          }
        },

        error: (failure) => [{ type: 'error', error: { type: 'api_error', message: failure.message } }],
      }
    },
  }
}

export const encodeEvent = (event: any) => Buffer.from(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
