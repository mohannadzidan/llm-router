import { useState } from 'react'
import { CloudArrowDownIcon, CircleNotchIcon } from '@phosphor-icons/react'
import { Errors, type Outcome } from '@/components/form-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { filledHeaders, SUBSCRIPTION, type Known } from '@/lib/draft'
import type { ConfigProvider } from '@/lib/types'
import { handleAuthError } from '@/lib/use-api'
import { fetchModelInfo } from './model-info'

type Fetched = { models?: string[]; error?: string }

export function ModelImport({
  provider,
  onImport,
}: {
  provider: ConfigProvider
  onImport: (names: string[], known: Known) => Promise<Outcome>
}) {
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(false)
  const [fetched, setFetched] = useState<Fetched>({})
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())

  const present = new Set(provider.models.map((m) => m.upstreamName?.trim() || m.name.trim()))
  const shown = (fetched.models ?? []).filter((m) => m.toLowerCase().includes(search.trim().toLowerCase()))
  const selectable = shown.filter((m) => !present.has(m))
  const allChosen = selectable.length > 0 && selectable.every((m) => chosen.has(m))

  async function load() {
    setOpen(true)
    setErrors([])
    setFetched({})
    setSearch('')
    setChosen(new Set())
    try {
      setFetched(
        await api<Fetched>('/api/providers/models', {
          method: 'POST',
          body: {
            id: provider.id,
            type: provider.type,
            baseUrl: provider.baseUrl?.trim() || null,
            auth: provider.auth,
            apiKey: provider.apiKey?.trim() || null,
            headers: filledHeaders(provider.headers),
          },
        }),
      )
    } catch (e) {
      if (!handleAuthError(e)) setFetched({ error: (e as Error).message })
    }
  }

  const toggle = (names: string[], on: boolean) => {
    const next = new Set(chosen)
    for (const name of names) {
      if (on) next.add(name)
      else next.delete(name)
    }
    setChosen(next)
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={load}>
        <CloudArrowDownIcon /> Fetch models
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import models</DialogTitle>
            <DialogDescription>
              {provider.type === SUBSCRIPTION
                ? "Anthropic's models, as models.dev lists them. Your plan may not include them all."
                : 'What this provider lists. Not every model supports the tool calls Claude Code needs.'}
            </DialogDescription>
          </DialogHeader>

          {fetched.error && (
            <p role="alert" className="text-sm text-destructive">
              {fetched.error}
            </p>
          )}
          {!fetched.models && !fetched.error && (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground" aria-busy="true">
              <CircleNotchIcon className="size-4 animate-spin" /> Fetching…
            </p>
          )}
          {fetched.models && (
            <div className="flex min-w-0 flex-col gap-2">
              <Input
                aria-label="Search models"
                placeholder={`Search ${fetched.models.length} models`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <label className="flex items-center gap-2 px-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={allChosen}
                  disabled={selectable.length === 0}
                  onChange={(e) => toggle(selectable, e.target.checked)}
                />
                Select all shown
              </label>
              <ul className="max-h-72 overflow-y-auto rounded-lg border">
                {shown.map((name) => (
                  <li key={name}>
                    <label className="flex items-center gap-2 px-2 py-1.5 text-sm hover:bg-muted has-disabled:text-muted-foreground">
                      <input
                        type="checkbox"
                        className="accent-primary"
                        checked={present.has(name) || chosen.has(name)}
                        disabled={present.has(name)}
                        onChange={(e) => toggle([name], e.target.checked)}
                      />
                      <span className="min-w-0 flex-1 font-mono text-xs break-all">{name}</span>
                      {present.has(name) && <span className="text-xs">added</span>}
                    </label>
                  </li>
                ))}
                {shown.length === 0 && (
                  <li className="px-2 py-6 text-center text-sm text-muted-foreground">No match.</li>
                )}
              </ul>
            </div>
          )}

          {errors.length > 0 && <Errors errors={errors} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={chosen.size === 0 || saving}
              onClick={async () => {
                setSaving(true)
                const names = [...chosen]
                // A catalog that cannot be read is no reason to refuse the import.
                const info = await fetchModelInfo(provider, names).catch(() => ({}))
                const failed = await onImport(names, info)
                setSaving(false)
                if (failed) setErrors(failed)
                else setOpen(false)
              }}
            >
              Add {chosen.size || ''} {chosen.size === 1 ? 'model' : 'models'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
