import type { Tokens } from './recorder'

const FIELDS = {
  input_tokens: 'input',
  output_tokens: 'output',
  cache_read_input_tokens: 'cacheRead',
  cache_creation_input_tokens: 'cacheWrite',
} as const

export function tokensFromAnthropic(usage: any): Partial<Tokens> {
  const tokens: Partial<Tokens> = {}
  for (const [field, name] of Object.entries(FIELDS)) {
    if (typeof usage?.[field] === 'number') tokens[name] = usage[field]
  }
  return tokens
}

/** Reads token counts from an Anthropic event stream passing by, without touching it. */
export function usageScanner(onTokens: (tokens: Partial<Tokens>) => void, onStart?: () => void) {
  const decoder = new TextDecoder()
  let pending = ''
  return (bytes: Uint8Array) => {
    pending += decoder.decode(bytes, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop()!
    for (const line of lines) {
      // A block opening is the first of the answer, even one of thinking that stays hidden.
      if (line.startsWith('data:') && line.includes('"content_block_start"')) onStart?.()
      // Skip the parse for the many events that carry no counts.
      if (!line.startsWith('data:') || !line.includes('"usage"')) continue
      try {
        const event = JSON.parse(line.slice(5))
        onTokens(tokensFromAnthropic(event.message?.usage ?? event.usage))
      } catch {
        // Not our concern: the client receives the bytes as they are.
      }
    }
  }
}
