import type { ConfigProvider } from './types'

const DEFAULT_ORIGINS: Record<string, string> = {
  openai: 'https://api.openai.com',
  groq: 'https://api.groq.com',
  together: 'https://api.together.xyz',
  anthropic: 'https://api.anthropic.com',
  google: 'https://generativelanguage.googleapis.com',
}

const originOf = ({ type, baseUrl }: ConfigProvider) => {
  const url = baseUrl?.trim() || DEFAULT_ORIGINS[type]
  return url && URL.canParse(url) ? new URL(url).origin : url
}

/** The router's rule: a stored key stays with its host, and must be entered again for another. */
export const needsKeyAgain = (saved: ConfigProvider, next: ConfigProvider) => originOf(saved) !== originOf(next)
