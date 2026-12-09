import type { ModelMessage, AssistantModelMessage, ToolCallPart } from 'ai'

interface OpenAIContentPart {
  type: 'text' | 'image_url'
  text?: string
  image_url?: { url: string; detail?: string }
}

interface OpenAIToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

interface OpenAIMessage {
  role: string
  content?: string | null | OpenAIContentPart[]
  tool_calls?: OpenAIToolCall[]
  tool_call_id?: string
  name?: string
}

function buildToolCallIdMap(messages: OpenAIMessage[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const msg of messages) {
    if (msg.role === 'assistant' && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        map.set(tc.id, tc.function.name)
      }
    }
  }
  return map
}

/** For roles whose content is text only: joins OpenAI's array form into a string. */
function textOf(content: OpenAIMessage['content']): string {
  if (!Array.isArray(content)) return content ?? ''
  return content.map((part) => part.text ?? '').join('')
}

export class BadRequestError extends Error {}

export function convertMessages(openaiMessages: unknown[]): ModelMessage[] {
  const msgs = openaiMessages as OpenAIMessage[]
  const toolNameMap = buildToolCallIdMap(msgs)
  const result: ModelMessage[] = []

  for (const msg of msgs) {
    if (msg.role === 'system') {
      result.push({ role: 'system', content: textOf(msg.content) })
      continue
    }

    if (msg.role === 'user') {
      if (typeof msg.content === 'string' || msg.content == null) {
        result.push({ role: 'user', content: msg.content ?? '' })
      } else {
        const parts = (msg.content as OpenAIContentPart[]).map((p) => {
          if (p.type === 'image_url' && p.image_url) {
            return { type: 'image' as const, image: new URL(p.image_url.url) }
          }
          return { type: 'text' as const, text: p.text ?? '' }
        })
        result.push({ role: 'user', content: parts })
      }
      continue
    }

    if (msg.role === 'assistant') {
      if (!msg.tool_calls || msg.tool_calls.length === 0) {
        result.push({ role: 'assistant', content: textOf(msg.content) } as AssistantModelMessage)
      } else {
        const toolCallParts: ToolCallPart[] = msg.tool_calls.map((tc) => {
          let input: unknown
          try {
            input = JSON.parse(tc.function.arguments || '{}')
          } catch {
            throw new BadRequestError(`Tool call "${tc.id}" has arguments that are not valid JSON`)
          }
          return { type: 'tool-call' as const, toolCallId: tc.id, toolName: tc.function.name, input }
        })
        const text = textOf(msg.content)
        const content: AssistantModelMessage['content'] = text
          ? [{ type: 'text' as const, text }, ...toolCallParts]
          : toolCallParts
        result.push({ role: 'assistant', content } as AssistantModelMessage)
      }
      continue
    }

    if (msg.role === 'tool') {
      const toolCallId = msg.tool_call_id ?? ''
      const toolName = toolNameMap.get(toolCallId) ?? msg.name ?? 'unknown'
      const rawContent = msg.content ?? ''
      result.push({
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId,
            toolName,
            output: { type: 'text', value: typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent) },
          },
        ],
      })
      continue
    }
  }

  return result
}
