import { useId, type ComponentProps } from 'react'
import { InfoTip } from '@/components/info-tip'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function Field({ label, help, ...props }: ComponentProps<typeof Input> & { label: string; help?: string }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        {help && <InfoTip about={label}>{help}</InfoTip>}
      </div>
      <Input id={id} {...props} />
    </div>
  )
}
