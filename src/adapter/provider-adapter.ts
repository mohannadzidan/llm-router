import { streamText, generateText, jsonSchema, APICallError } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGroq } from '@ai-sdk/groq'
import { createTogetherAI } from '@ai-sdk/togetherai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { LanguageModel, ToolSet } from 'ai'
import type { Model } from '../registry/model-registry'
import { convertMessages } from './messages'
import logger from '../logger'

export interface NonStreamingResponse {
  id: string
  object: 'chat.completion'
  created: number
  model: string
  choices: Array<{
    index: number
    message: {
      role: 'assistant'
      content: string | null
      tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
    }
    finish_reason: string
  }>
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
}

export type AdapterResult =
  | { success: true; stream: false; body: NonStreamingResponse }
  | { success: true; stream: true; chunks: AsyncGenerator<unknown> }
  | { success: false; statusCode: number; message: string }

type OpenAITool = { type: 'function'; function: { name: string; description?: string; parameters?: unknown } }
type OpenAIToolChoice =
  | 'auto' | 'none' | 'required'
  | { type: 'function'; function: { name: string } }

interface ChatRequest {
  model: string
  messages: unknown[]
  stream?: boolean
  temperature?: number
  max_tokens?: number
  top_p?: number
  stop?: string | string[]
  tools?: OpenAITool[]
  tool_choice?: OpenAIToolChoice
  frequency_penalty?: number
  presence_penalty?: number
  seed?: number
  [key: string]: unknown
}

const KNOWN_FIELDS = new Set([
  'model', 'messages', 'stream', 'temperature', 'max_tokens', 'top_p', 'stop',
  'tools', 'tool_choice', 'frequency_penalty', 'presence_penalty', 'seed',
])

function createSdkModel(model: Model): LanguageModel {
  switch (model.provider) {
    case 'openai': {
      const opts: Record<string, unknown> = { apiKey: model.apiKey }
      if (model.baseUrl) opts.baseURL = model.baseUrl
      return createOpenAI(opts)(model.model)
    }
    case 'anthropic':
      return createAnthropic({ apiKey: model.apiKey })(model.model)
    case 'groq':
      return createGroq({ apiKey: model.apiKey })(model.model)
    case 'together':
      return createTogetherAI({ apiKey: model.apiKey })(model.model)
    case 'google':
      return createGoogleGenerativeAI({ apiKey: model.apiKey })(model.model)
    default:
      throw new Error(`Unsupported provider: ${model.provider}`)
  }
}

function extractStatusCode(err: unknown): number {
  if (err instanceof APICallError && err.statusCode != null) return err.statusCode
  return 500
}

function extractMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

function buildSdkOptions(model: Model, request: ChatRequest) {
  const unknown: string[] = []
  for (const key of Object.keys(request)) {
    if (!KNOWN_FIELDS.has(key)) unknown.push(key)
  }
  if (unknown.length > 0) {
    logger.warn({ provider: model.provider, model: model.model, fields: unknown }, 'Unsupported request fields dropped')
  }

  const stop = typeof request.stop === 'string' ? [request.stop] : request.stop

  let tools: ToolSet | undefined
  if (request.tools && request.tools.length > 0) {
    tools = {}
    for (const t of request.tools) {
      tools[t.function.name] = {
        description: t.function.description,
        inputSchema: jsonSchema(t.function.parameters as object ?? {}),
      }
    }
  }

  let toolChoice: unknown
  if (request.tool_choice) {
    if (typeof request.tool_choice === 'string') {
      toolChoice = request.tool_choice
    } else if (request.tool_choice.type === 'function') {
      toolChoice = { type: 'tool', toolName: request.tool_choice.function.name }
    }
  }

  return {
    messages: convertMessages(request.messages),
    temperature: request.temperature,
    maxTokens: request.max_tokens,
    topP: request.top_p,
    stopSequences: stop,
    tools,
    toolChoice: toolChoice as never,
    frequencyPenalty: request.frequency_penalty,
    presencePenalty: request.presence_penalty,
    seed: request.seed,
    maxRetries: 0,
  }
}

function mapFinishReason(reason: string): string {
  if (reason === 'tool-calls') return 'tool_calls'
  if (reason === 'content-filter') return 'content_filter'
  return reason
}

function genId(): string {
  return `chatcmpl-${Math.random().toString(36).slice(2, 11)}`
}

export async function callAdapter(
  model: Model,
  routerName: string,
  request: ChatRequest,
): Promise<AdapterResult> {
  const sdkModel = createSdkModel(model)
  const opts = buildSdkOptions(model, request)

  if (!request.stream) {
    try {
      const result = await generateText({ model: sdkModel, ...opts })
      const toolCalls = result.toolCalls
      const hasToolCalls = toolCalls && toolCalls.length > 0
      const usage = result.usage
      return {
        success: true,
        stream: false,
        body: {
          id: genId(),
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: routerName,
          choices: [{
            index: 0,
            message: {
              role: 'assistant',
              content: hasToolCalls ? null : (result.text || null),
              ...(hasToolCalls ? {
                tool_calls: toolCalls.map(tc => ({
                  id: tc.toolCallId,
                  type: 'function' as const,
                  function: { name: tc.toolName, arguments: JSON.stringify(tc.input) },
                })),
              } : {}),
            },
            finish_reason: mapFinishReason(result.finishReason),
          }],
          usage: {
            prompt_tokens: usage.inputTokens ?? 0,
            completion_tokens: usage.outputTokens ?? 0,
            total_tokens: (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0),
          },
        },
      }
    } catch (err) {
      return { success: false, statusCode: extractStatusCode(err), message: extractMessage(err) }
    }
  }

  // Streaming
  const id = genId()
  const created = Math.floor(Date.now() / 1000)

  let streamResult: ReturnType<typeof streamText>
  try {
    streamResult = streamText({ model: sdkModel, ...opts })
  } catch (err) {
    return { success: false, statusCode: extractStatusCode(err), message: extractMessage(err) }
  }

  const iter = streamResult.fullStream[Symbol.asyncIterator]()

  let firstPart: IteratorResult<Awaited<ReturnType<typeof iter.next>>['value']>
  try {
    firstPart = await iter.next() as typeof firstPart
  } catch (err) {
    return { success: false, statusCode: extractStatusCode(err), message: extractMessage(err) }
  }

  if (!firstPart.done && firstPart.value.type === 'error') {
    const err = firstPart.value.error
    return { success: false, statusCode: extractStatusCode(err), message: extractMessage(err) }
  }

  async function* chunkGenerator(): AsyncGenerator<unknown> {
    const toolCallIndexMap = new Map<string, number>()
    let nextToolIndex = 0

    async function* processAll() {
      if (!firstPart.done) yield firstPart.value
      while (true) {
        let next: IteratorResult<unknown>
        try {
          next = await iter.next() as IteratorResult<unknown>
        } catch (err) {
          yield { type: 'error', error: err }
          return
        }
        if (next.done) return
        yield next.value
      }
    }

    for await (const part of processAll()) {
      const p = part as Record<string, unknown>

      if (p.type === 'text-delta') {
        yield {
          id, object: 'chat.completion.chunk', created, model: routerName,
          choices: [{ index: 0, delta: { content: p.text as string }, finish_reason: null }],
        }
        continue
      }

      if (p.type === 'tool-input-start') {
        const idx = nextToolIndex++
        toolCallIndexMap.set(p.id as string, idx)
        yield {
          id, object: 'chat.completion.chunk', created, model: routerName,
          choices: [{
            index: 0,
            delta: {
              tool_calls: [{
                index: idx,
                id: p.id as string,
                type: 'function',
                function: { name: p.toolName as string, arguments: '' },
              }],
            },
            finish_reason: null,
          }],
        }
        continue
      }

      if (p.type === 'tool-input-delta') {
        const idx = toolCallIndexMap.get(p.id as string) ?? 0
        yield {
          id, object: 'chat.completion.chunk', created, model: routerName,
          choices: [{
            index: 0,
            delta: { tool_calls: [{ index: idx, function: { arguments: p.delta as string } }] },
            finish_reason: null,
          }],
        }
        continue
      }

      if (p.type === 'finish') {
        const usage = p.totalUsage as { inputTokens?: number; outputTokens?: number } | undefined
        yield {
          id, object: 'chat.completion.chunk', created, model: routerName,
          choices: [{ index: 0, delta: {}, finish_reason: mapFinishReason(p.finishReason as string) }],
          ...(usage ? {
            usage: {
              prompt_tokens: usage.inputTokens ?? 0,
              completion_tokens: usage.outputTokens ?? 0,
              total_tokens: (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0),
            },
          } : {}),
        }
        continue
      }

      if (p.type === 'error') {
        const errMsg = extractMessage(p.error)
        yield { error: { message: errMsg, type: 'router_error', code: 500 } }
        return
      }
    }
  }

  return { success: true, stream: true, chunks: chunkGenerator() }
}
