const STORAGE_KEY = 'gateway-key'

// Per tab: the key is not left behind when the tab closes.
export const getKey = () => sessionStorage.getItem(STORAGE_KEY) ?? ''
export const setKey = (key: string) => sessionStorage.setItem(STORAGE_KEY, key)
export const clearKey = () => sessionStorage.removeItem(STORAGE_KEY)

export class ApiError extends Error {
  readonly status: number
  readonly errors: string[]

  constructor(status: number, errors: string[]) {
    super(errors.join('\n'))
    this.status = status
    this.errors = errors
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? 'GET',
    headers: {
      'x-gateway-key': getKey(),
      ...(init.body !== undefined && { 'content-type': 'application/json' }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const payload = await response.json().catch(() => undefined)
  if (!response.ok) {
    const error = payload?.error
    throw new ApiError(response.status, error?.errors ?? [error?.message ?? `The router answered ${response.status}`])
  }
  return payload as T
}
