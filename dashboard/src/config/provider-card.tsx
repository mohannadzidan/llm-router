import { RiAddLine, RiDeleteBinLine } from '@remixicon/react'
import { Choice } from '@/components/choice'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { addModels, newModel } from '@/lib/draft'
import type { ConfigModel, ConfigProvider, ConfigResponse } from '@/lib/types'
import { Field } from './field'
import { ModelImport } from './model-import'

const BASE_URL_TYPES = new Set(['openai', 'anthropic-compatible'])

export function ProviderCard({
  provider,
  types,
  status,
  onChange,
  onRemove,
}: {
  provider: ConfigProvider
  types: string[]
  status: ConfigResponse['status']
  onChange: (provider: ConfigProvider) => void
  onRemove: () => void
}) {
  const set = (changes: Partial<ConfigProvider>) => onChange({ ...provider, ...changes })
  const setModel = (index: number, changes: Partial<ConfigModel>) =>
    set({ models: provider.models.map((m, i) => (i === index ? { ...m, ...changes } : m)) })
  const reference = provider.name?.trim() || provider.type
  const paused = (model: string) => status.find((s) => s.provider === reference && s.model === model)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{reference}</CardTitle>
        <CardAction>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove provider ${reference}`} onClick={onRemove}>
            <RiDeleteBinLine />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label>Type</Label>
            <Choice
              label="Provider type"
              className="w-full"
              value={provider.type}
              options={types.map((t) => ({ value: t, label: t }))}
              onChange={(type) =>
                set({
                  type,
                  baseUrl: BASE_URL_TYPES.has(type) ? provider.baseUrl : null,
                  auth: type === 'anthropic-compatible' ? provider.auth : null,
                  models:
                    type === 'openai' ? provider.models : provider.models.map((m) => ({ ...m, reasoningEffort: null })),
                })
              }
            />
          </div>
          <Field
            label="Name (optional)"
            value={provider.name ?? ''}
            placeholder={provider.type}
            onChange={(e) => set({ name: e.target.value })}
          />
          {BASE_URL_TYPES.has(provider.type) && (
            <Field
              label="Base URL"
              value={provider.baseUrl ?? ''}
              placeholder="https://…"
              onChange={(e) => set({ baseUrl: e.target.value })}
            />
          )}
          {provider.type === 'anthropic-compatible' && (
            <div className="flex flex-col gap-1.5">
              <Label>Key header</Label>
              <Choice
                label="Key header"
                className="w-full"
                value={provider.auth ?? 'bearer'}
                options={[
                  { value: 'bearer', label: 'Authorization: Bearer' },
                  { value: 'x-api-key', label: 'x-api-key' },
                ]}
                onChange={(auth) => set({ auth })}
              />
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <Field
              label={provider.id ? 'Replace key' : 'API key'}
              type="password"
              autoComplete="off"
              value={provider.apiKey ?? ''}
              placeholder={provider.id ? 'Leave empty to keep' : 'Key or ${NAME_API_KEY}'}
              onChange={(e) => set({ apiKey: e.target.value })}
            />
            {provider.id && (
              <p className="text-xs break-all text-muted-foreground">
                Current: {provider.keyReference ? `${provider.keyReference} · ` : ''}
                {provider.keyPreview ? `${provider.keyPreview}…` : 'not set'}
              </p>
            )}
            {provider.keyReadable === false && (
              <p className="text-xs text-destructive">This key can't be read. Enter it again.</p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="font-heading text-sm">Models</h3>
          {provider.models.map((model, i) => (
            <div
              key={i}
              className="grid items-end gap-2 border-t pt-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_1fr_auto]"
            >
              <Field label="Model" value={model.name} onChange={(e) => setModel(i, { name: e.target.value })} />
              <Field
                label="Provider's model ID"
                value={model.upstreamName ?? ''}
                placeholder="Same as model"
                onChange={(e) => setModel(i, { upstreamName: e.target.value })}
              />
              <Field
                label="Max output"
                type="number"
                min={1}
                value={model.maxOutputTokens ?? ''}
                placeholder="No limit"
                onChange={(e) => setModel(i, { maxOutputTokens: e.target.value ? Number(e.target.value) : null })}
              />
              <Field
                label="Reasoning effort"
                value={model.reasoningEffort ?? ''}
                disabled={provider.type !== 'openai'}
                placeholder="Default"
                onChange={(e) => setModel(i, { reasoningEffort: e.target.value })}
              />
              <div className="flex items-center gap-2">
                {paused(model.name) && (
                  <Badge variant="destructive">Paused {Math.ceil(paused(model.name)!.retryInMs / 1000)} s</Badge>
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove model ${model.name}`}
                  onClick={() => set({ models: provider.models.filter((_, j) => j !== i) })}
                >
                  <RiDeleteBinLine />
                </Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => set({ models: [...provider.models, newModel()] })}>
              <RiAddLine /> Add model
            </Button>
            <ModelImport provider={provider} onImport={(names) => set({ models: addModels(provider.models, names) })} />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
