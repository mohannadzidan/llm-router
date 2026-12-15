import type { GenerateTextResult, ToolSet } from 'ai'

export function genId(): string {
  return `chatcmpl-${Math.random().toString(36).slice(2, 11)}`
}

export function mapFinishReason(reason: string): string {
  if (reason === 'tool-calls') return 'tool_calls'
  if (reason === 'content-filter') return 'content_filter'
  return reason
}

export function mapUsage(usage: { inputTokens?: number; outputTokens?: number }) {
  const prompt_tokens = usage.inputTokens ?? 0
  const completion_tokens = usage.outputTokens ?? 0
  return { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens }
}

export function toCompletion(routerName: string, result: GenerateTextResult<ToolSet, never>, reasoning?: string) {
  const toolCalls = result.toolCalls ?? []
  const hasToolCalls = toolCalls.length > 0
  return {
    id: genId(),
    object: 'chat.completion' as const,
    created: Math.floor(Date.now() / 1000),
    model: routerName,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant' as const,
          content: hasToolCalls ? null : result.text || null,
          ...(reasoning ? { reasoning_content: reasoning } : {}),
          ...(hasToolCalls
            ? {
                tool_calls: toolCalls.map((tc) => ({
                  id: tc.toolCallId,
                  type: 'function' as const,
                  function: { name: tc.toolName, arguments: JSON.stringify(tc.input) },
                })),
              }
            : {}),
        },
        finish_reason: mapFinishReason(result.finishReason),
      },
    ],
    usage: mapUsage(result.usage),
  }
}
