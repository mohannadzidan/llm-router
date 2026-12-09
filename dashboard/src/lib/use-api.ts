import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, clearKey } from './api'

export interface Loaded<T> {
  /** The latest answer. While `stale`, it is the previous one. */
  data?: T
  error?: string
  stale: boolean
  reload: () => void
}

/** A rejected key sends the viewer back to the sign-in screen. */
export function handleAuthError(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 401) return false
  clearKey()
  location.reload()
  return true
}

/** Keeps showing the last answer while the next one loads, so that nothing flickers. */
export function useApi<T>(path: string, refreshMs?: number): Loaded<T> {
  const [state, setState] = useState<{ path?: string; data?: T; error?: string }>({})
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    let current = true
    const load = () => {
      api<T>(path)
        .then((data) => current && setState({ path, data }))
        .catch((error: Error) => {
          if (!current || handleAuthError(error)) return
          setState((previous) => ({ path, data: previous.data, error: error.message }))
        })
    }
    load()
    const timer = refreshMs ? setInterval(() => document.hidden || load(), refreshMs) : undefined
    return () => {
      current = false
      clearInterval(timer)
    }
    // `attempt` is not read: changing it is how `reload` runs this again.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [path, refreshMs, attempt])

  const fresh = state.path === path
  return { data: state.data, error: fresh ? state.error : undefined, stale: !fresh, reload }
}
