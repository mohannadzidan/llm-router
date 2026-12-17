import { useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, ApiError, clearKey, getKey, setKey } from '@/lib/api'

export function KeyGate({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(() => getKey() !== '')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string>()

  if (open) return children

  async function submit(event: FormEvent) {
    event.preventDefault()
    setKey(value.trim())
    try {
      await api('/api/config')
      setOpen(true)
    } catch (e) {
      clearKey()
      setError(e instanceof ApiError && e.status === 401 ? 'That key was not accepted.' : (e as Error).message)
    }
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <img src="/logo.png" alt="" className="mb-2 size-16" />
          <CardTitle>Physar</CardTitle>
          <CardDescription>
            It is in <code className="font-mono">gateway.key</code> in the router's data folder.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-3" onSubmit={submit}>
            <Label htmlFor="gateway-key">Gateway key</Label>
            <Input
              id="gateway-key"
              type="password"
              autoComplete="current-password"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              required
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit">Open dashboard</Button>
          </form>
        </CardContent>
      </Card>
    </main>
  )
}
