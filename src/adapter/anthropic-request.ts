import { jsonSchema, type ModelMessage, type ToolSet } from 'ai'
import { BadRequestError } from './messages'
import type { SdkOptions } from './request'

type Block = Record<string, any>

export interface AnthropicRequest {
  model: string
  messages: Array<{ role: string; content: string | Block[] }>
  system?: string | Block[]
  max_tokens?: number
  temperature?: number
  top_p?: number
  stop_sequences?: string[]
  tools?: Block[]
  tool_choice?: { type: 'auto' | 'any' | 'tool' | 'none'; name?: string }
  stream?: boolean
}

/** Signs thinking from other models, which Anthropic would reject if it came back in a history. */
// Keeps the app's old name: it is stored in existing conversations, and is how they are recognized.
export const ROUTER_SIGNATURE = 'llm-router'

/** The messages without the router's own thinking, or undefined if they have none. */
export function withoutRouterThinking(messages: unknown): AnthropicRequest['messages'] | undefined {
  if (!Array.isArray(messages)) return undefined
  const ours = (b: Block) => b?.type === 'thinking' && b.signature === ROUTER_SIGNATURE
  let changed = false
  const kept = (messages as AnthropicRequest['messages']).flatMap((message) => {
    if (!Array.isArray(message?.content) || !message.content.some(ours)) return [message]
    changed = true
    const content = message.content.filter((b) => !ours(b))
    return content.length > 0 ? [{ ...message, content }] : []
  })
  return changed ? kept : undefined
}

const blocksOf = (content: string | Block[] | undefined): Block[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? [])

const textOf = (content: string | Block[] | undefined) =>
  blocksOf(content)
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')

/** Other providers use ids that Anthropic rejects, which would break a later switch back to Claude. */
export const safeToolId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_')

function imagePart(block: Block) {
  const { source } = block
  if (source?.type === 'base64') return { type: 'image' as const, image: source.data, mediaType: source.media_type }
  if (source?.type === 'url') return { type: 'image' as const, image: new URL(source.url) }
  throw new BadRequestError('Unsupported image source')
}

function userPart(block: Block) {
  if (block.type === 'image') return imagePart(block)
  if (block.type === 'text') return { type: 'text' as const, text: block.text as string }
  const text = block.type === 'document' && block.source?.type === 'text' ? block.source.data : undefined
  return {
    type: 'text' as const,
    text: (text as string | undefined) ?? `[${block.type} omitted: not supported by this model]`,
  }
}

function toolResultText(content: string | Block[] | undefined): string {
  return blocksOf(content)
    .map((b) => {
      if (b.type === 'text') return b.text
      if (b.type === 'tool_reference') return `Tool ${b.tool_name} is now available.`
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function convertMessages(request: AnthropicRequest): ModelMessage[] {
  const result: ModelMessage[] = []
  const toolNames = new Map<string, string>()

  const system = textOf(request.system)
  if (system) result.push({ role: 'system', content: system })

  for (const message of request.messages) {
    const blocks = blocksOf(message.content)

    if (message.role === 'assistant') {
      // Thinking blocks are signed by Claude and mean nothing to another model.
      const content: any[] = []
      for (const block of blocks) {
        if (block.type === 'text' && block.text) content.push({ type: 'text', text: block.text })
        if (block.type === 'tool_use') {
          toolNames.set(block.id, block.name)
          content.push({
            type: 'tool-call',
            toolCallId: safeToolId(block.id),
            toolName: block.name,
            input: block.input,
          })
        }
      }
      if (content.length > 0) result.push({ role: 'assistant', content })
      continue
    }

    if (message.role === 'system') {
      // Many OpenAI-compatible servers only accept a system message at the start.
      result.push({ role: 'user', content: textOf(message.content) })
      continue
    }

    const toolResults: any[] = []
    const rest: any[] = []
    for (const block of blocks) {
      if (block.type !== 'tool_result') {
        rest.push(userPart(block))
        continue
      }
      toolResults.push({
        type: 'tool-result',
        toolCallId: safeToolId(block.tool_use_id),
        toolName: toolNames.get(block.tool_use_id) ?? 'unknown',
        output: { type: block.is_error ? 'error-text' : 'text', value: toolResultText(block.content) },
      })
      // Tool messages carry text only, so images follow in the user message.
      rest.push(
        ...blocksOf(block.content)
          .filter((b) => b.type === 'image')
          .map(imagePart),
      )
    }
    // Results must directly follow the calls they answer.
    if (toolResults.length > 0) result.push({ role: 'tool', content: toolResults })
    if (rest.length > 0) result.push({ role: 'user', content: rest })
  }

  return result
}

export function buildAnthropicOptions(request: AnthropicRequest): SdkOptions {
  // Server tools such as web search run inside Anthropic's API, so they are left out.
  const custom = (request.tools ?? []).filter((t) => t.input_schema)
  const tools: ToolSet | undefined =
    custom.length === 0
      ? undefined
      : Object.fromEntries(
          custom.map((t) => [t.name, { description: t.description, inputSchema: jsonSchema(t.input_schema) }]),
        )

  const choice = request.tool_choice
  const toolChoice =
    !choice || !tools
      ? undefined
      : choice.type === 'any'
        ? ('required' as const)
        : choice.type === 'tool'
          ? { type: 'tool' as const, toolName: choice.name! }
          : choice.type

  return {
    messages: convertMessages(request),
    temperature: request.temperature,
    maxOutputTokens: request.max_tokens,
    topP: request.top_p,
    stopSequences: request.stop_sequences,
    tools,
    toolChoice,
    frequencyPenalty: undefined,
    presencePenalty: undefined,
    seed: undefined,
    reasoningEffort: undefined,
    maxRetries: 0,
  }
}
