import { jsonSchema, type ToolSet } from 'ai'
import { parseEffort } from './effort'
import { convertMessages } from './messages'
import logger from '../logger'

type OpenAITool = { type: 'function'; function: { name: string; description?: string; parameters?: unknown } }
type OpenAIToolChoice = 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } }

export interface ChatRequest {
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
  reasoning_effort?: string | null
  [key: string]: unknown
}

const KNOWN_FIELDS = new Set([
  'model',
  'messages',
  'stream',
  'temperature',
  'max_tokens',
  'top_p',
  'stop',
  'tools',
  'tool_choice',
  'frequency_penalty',
  'presence_penalty',
  'seed',
  'reasoning_effort',
])

export function buildSdkOptions(request: ChatRequest) {
  const unknown = Object.keys(request).filter((key) => !KNOWN_FIELDS.has(key))
  if (unknown.length > 0) logger.warn({ fields: unknown }, 'Unsupported request fields dropped')

  let tools: ToolSet | undefined
  if (request.tools && request.tools.length > 0) {
    tools = {}
    for (const t of request.tools) {
      tools[t.function.name] = {
        description: t.function.description,
        inputSchema: jsonSchema((t.function.parameters ?? {}) as object),
      }
    }
  }

  const choice = request.tool_choice
  const toolChoice = typeof choice === 'object' ? { type: 'tool' as const, toolName: choice.function.name } : choice

  return {
    messages: convertMessages(request.messages),
    temperature: request.temperature,
    maxOutputTokens: request.max_tokens,
    topP: request.top_p,
    stopSequences: typeof request.stop === 'string' ? [request.stop] : request.stop,
    tools,
    toolChoice,
    frequencyPenalty: request.frequency_penalty,
    presencePenalty: request.presence_penalty,
    seed: request.seed,
    reasoningEffort: parseEffort(request.reasoning_effort),
    maxRetries: 0,
  }
}

export type SdkOptions = ReturnType<typeof buildSdkOptions>
