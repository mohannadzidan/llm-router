import { useState } from 'react'

/** The page being read. It goes back to the first one whenever what is listed (`key`) changes. */
export function usePage(key: string) {
  const [state, setState] = useState({ key, page: 0 })
  const page = state.key === key ? state.page : 0
  return [page, (next: number) => setState({ key, page: next })] as const
}
