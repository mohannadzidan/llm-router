import { useState, type ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/** Why something was not saved, or nothing once it was. */
export type Outcome = string[] | null

export function Errors({ errors }: { errors: string[] }) {
  return (
    <Alert variant="destructive" className="max-h-32 overflow-auto">
      <AlertDescription>
        {errors.map((message) => (
          <p key={message}>{message}</p>
        ))}
      </AlertDescription>
    </Alert>
  )
}

/** A modal that stays open, showing why, until its change is saved. Render it only while in use. */
export function FormDialog({
  title,
  description,
  submitLabel = 'Save',
  destructive,
  disabled,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  description?: ReactNode
  submitLabel?: string
  destructive?: boolean
  disabled?: boolean
  onSubmit: () => Promise<Outcome>
  onClose: () => void
  children?: ReactNode
}) {
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form
          className="flex min-w-0 flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault()
            setSaving(true)
            const failed = await onSubmit()
            setSaving(false)
            if (failed) setErrors(failed)
            else onClose()
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
          {errors.length > 0 && <Errors errors={errors} />}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={saving || disabled}>
              {saving ? 'Saving…' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
