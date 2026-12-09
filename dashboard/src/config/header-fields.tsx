import { RiAddLine, RiCloseLine } from '@remixicon/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { ConfigProvider } from '@/lib/types'

type Headers = ConfigProvider['headers']

export function HeaderFields({ headers, onChange }: { headers: Headers; onChange: (headers: Headers) => void }) {
  const set = (index: number, changes: Partial<Headers[number]>) =>
    onChange(headers.map((h, i) => (i === index ? { ...h, ...changes } : h)))

  return (
    <div className="flex flex-col gap-1.5">
      <Label>Custom headers</Label>
      <p className="text-xs text-muted-foreground">Sent with every request to this provider.</p>
      {headers.map((header, i) => (
        <div key={i} className="flex gap-2">
          <Input
            aria-label={`Header ${i + 1} name`}
            placeholder="Name"
            className="w-2/5 font-mono"
            value={header.name}
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <Input
            aria-label={`Header ${i + 1} value`}
            placeholder="Value"
            autoComplete="off"
            className="min-w-0 flex-1 font-mono"
            value={header.value}
            onChange={(e) => set(i, { value: e.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove header ${header.name || i + 1}`}
            onClick={() => onChange(headers.filter((_, j) => j !== i))}
          >
            <RiCloseLine />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => onChange([...headers, { name: '', value: '' }])}
      >
        <RiAddLine /> Add header
      </Button>
    </div>
  )
}
