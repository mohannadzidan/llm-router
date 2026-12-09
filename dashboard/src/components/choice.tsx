import type { ReactNode } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export interface Option {
  value: string
  label: ReactNode
}

export function Choice({
  value,
  options,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string
  options: Option[]
  onChange: (value: string) => void
  /** Read by screen readers. */
  label: string
  placeholder?: string
  className?: string
}) {
  return (
    <Select items={options} value={value || null} onValueChange={(next) => next !== null && onChange(String(next))}>
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
