import type { Format } from './format'
import { genId, mapFinishReason, mapUsage, toCompletion } from './response'

/** Stateful converter from AI SDK stream parts to OpenAI chunks; null for parts with no equivalent. */
export function chunkConverter(routerName: string) {
  const id = genId()
  const created = Math.floor(Date.now() / 1000)
  const toolIndexes = new Map<string, number>()

  const chunk = (delta: object, finish_reason: string | null = null) => ({
    id,
    object: 'chat.completion.chunk',
    created,
    model: routerName,
    choices: [{ index: 0, delta, finish_reason }],
  })

  return (part: Record<string, any>): object | null => {
    switch (part.type) {
      case 'text-delta':
        return chunk({ content: part.text })
      case 'reasoning-delta':
        return part.text ? chunk({ reasoning_content: part.text }) : null
      case 'tool-input-start': {
        const index = toolIndexes.size
        toolIndexes.set(part.id, index)
        return chunk({
          tool_calls: [{ index, id: part.id, type: 'function', function: { name: part.toolName, arguments: '' } }],
        })
      }
      case 'tool-input-delta':
        return chunk({ tool_calls: [{ index: toolIndexes.get(part.id) ?? 0, function: { arguments: part.delta } }] })
      case 'finish':
        return {
          ...chunk({}, mapFinishReason(part.finishReason)),
          ...(part.totalUsage ? { usage: mapUsage(part.totalUsage) } : {}),
        }
      default:
        return null
    }
  }
}

export function openAiFormat(routerName: string): Format {
  return {
    response: (result, reasoning) => toCompletion(routerName, result, reasoning),
    stream() {
      const convert = chunkConverter(routerName)
      return {
        start: () => [],
        part: (part) => {
          const chunk = convert(part)
          return chunk ? [chunk] : []
        },
        error: (failure) => [{ error: { message: failure.message, type: 'router_error', code: failure.status } }],
      }
    },
  }
}
