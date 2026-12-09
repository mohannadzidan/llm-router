import { api } from '@/lib/api'
import type { ConfigProvider, ModelInfo } from '@/lib/types'

/** What the public catalog says about these models; those it does not know are left out. */
export async function fetchModelInfo(
  provider: Pick<ConfigProvider, 'type' | 'baseUrl'>,
  names: string[],
): Promise<Record<string, ModelInfo>> {
  const { info } = await api<{ info: Record<string, ModelInfo> }>('/api/models/info', {
    method: 'POST',
    body: { type: provider.type, baseUrl: provider.baseUrl?.trim() || null, names },
  })
  return info
}
