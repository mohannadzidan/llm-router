import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CopyIcon, PlusIcon } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Field } from '@/config/field'
import { FormDialog, type Outcome } from '@/components/form-dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/layout/page-header'
import { api, ApiError } from '@/lib/api'
import { formatCost, formatDateTime } from '@/lib/format'
import type { GatewayApp } from '@/lib/types'
import { useApi } from '@/lib/use-api'
import { REFRESH_MS } from '@/pages/use-performance'
import { Empty, Failed, Loading } from '@/usage/status'

const failure = (err: unknown): Outcome => (err instanceof ApiError ? err.errors : [(err as Error).message])

type Dialog =
  | { type: 'app'; app?: GatewayApp }
  | { type: 'key'; app: GatewayApp }
  | { type: 'delete'; app: GatewayApp }
  | { type: 'revoke'; app: GatewayApp; keyId: number; label: string }

export function AppsPage() {
  const { data, error, reload } = useApi<{ apps: GatewayApp[] }>('/api/apps', REFRESH_MS)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  // A key can be read only once, right after it is made.
  const [fresh, setFresh] = useState<{ app: string; key: string } | null>(null)
  const close = () => setDialog(null)

  return (
    <>
      <PageHeader
        title="Apps"
        description="Each app calls the gateway with its own keys and has a dollar quota that starts again on its reset day."
      >
        <Button onClick={() => setDialog({ type: 'app' })}>
          <PlusIcon /> New app
        </Button>
      </PageHeader>
      {error && <Failed message={error} retry={reload} />}
      {!data && !error && <Loading />}
      {data?.apps.length === 0 && (
        <Empty title="No apps">Create an app, then give it a key to call the gateway with.</Empty>
      )}
      {fresh && (
        <Alert className="mb-4">
          <AlertTitle>New key for {fresh.app}</AlertTitle>
          <AlertDescription>
            <p>Copy it now. It is not shown again.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">{fresh.key}</code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigator.clipboard.writeText(fresh.key).then(() => toast.success('Copied'))}
              >
                <CopyIcon /> Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
                Done
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-4">
        {data?.apps.map((app) => (
          <AppCard key={app.id} app={app} open={setDialog} />
        ))}
      </div>

      {dialog?.type === 'app' && <AppDialog app={dialog.app} onClose={close} onSaved={reload} />}
      {dialog?.type === 'key' && (
        <KeyDialog
          app={dialog.app}
          onClose={close}
          onMade={(key) => {
            setFresh({ app: dialog.app.name, key })
            reload()
          }}
        />
      )}
      {dialog?.type === 'delete' && (
        <FormDialog
          title={`Delete ${dialog.app.name}?`}
          description="Its keys stop working at once. Its past requests stay on record."
          submitLabel="Delete"
          destructive
          onClose={close}
          onSubmit={async () => {
            try {
              await api(`/api/apps/${dialog.app.id}`, { method: 'DELETE' })
              reload()
              return null
            } catch (err) {
              return failure(err)
            }
          }}
        />
      )}
      {dialog?.type === 'revoke' && (
        <FormDialog
          title={`Revoke "${dialog.label}"?`}
          description="Calls using this key are refused from now on. This cannot be undone."
          submitLabel="Revoke"
          destructive
          onClose={close}
          onSubmit={async () => {
            try {
              await api(`/api/apps/${dialog.app.id}/keys/${dialog.keyId}`, { method: 'DELETE' })
              reload()
              return null
            } catch (err) {
              return failure(err)
            }
          }}
        />
      )}
    </>
  )
}

function AppCard({ app, open }: { app: GatewayApp; open: (dialog: Dialog) => void }) {
  const used = app.quotaUsd > 0 ? app.spent / app.quotaUsd : 0
  const over = used >= 1
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Link
            to="/requests"
            search={(previous) => ({ ...previous, app: String(app.id) })}
            className="hover:underline"
          >
            {app.name}
          </Link>
          {over && <Badge variant="destructive">Quota used</Badge>}
        </CardTitle>
        <CardAction className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => open({ type: 'key', app })}>
            New key
          </Button>
          <Button size="sm" variant="outline" onClick={() => open({ type: 'app', app })}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" onClick={() => open({ type: 'delete', app })}>
            Delete
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div>
          <div className="mb-1 flex justify-between text-sm">
            <span className="tabular-nums">
              {formatCost(app.spent)} of {formatCost(app.quotaUsd)}
            </span>
            <span className="text-muted-foreground">Resets {formatDateTime(app.resetsAt)}</span>
          </div>
          <div
            role="progressbar"
            aria-label={`${app.name} quota used`}
            aria-valuenow={Math.round(Math.min(used, 1) * 100)}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={`h-full ${over ? 'bg-destructive' : used > 0.8 ? 'bg-amber-500' : 'bg-primary'}`}
              style={{ width: `${Math.min(used, 1) * 100}%` }}
            />
          </div>
        </div>
        {app.keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No keys yet: this app cannot call the gateway.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Key</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Spent this period</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {app.keys.map((key) => (
                <TableRow key={key.id} className={key.revokedAt ? 'opacity-60' : ''}>
                  <TableCell>
                    <span className="font-medium">{key.label}</span>{' '}
                    <span className="font-mono text-xs text-muted-foreground">{key.prefix}…</span>
                    {key.revokedAt && (
                      <Badge variant="secondary" className="ml-2">
                        Revoked
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{formatDateTime(key.createdAt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCost(key.spent)}</TableCell>
                  <TableCell className="text-right">
                    {!key.revokedAt && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => open({ type: 'revoke', app, keyId: key.id, label: key.label })}
                      >
                        Revoke
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function AppDialog({ app, onClose, onSaved }: { app?: GatewayApp; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(app?.name ?? '')
  const [quota, setQuota] = useState(app ? String(app.quotaUsd) : '')
  const [day, setDay] = useState(String(app?.resetDay ?? 1))
  const body = { name: name.trim(), quotaUsd: Number(quota), resetDay: Number(day) }
  return (
    <FormDialog
      title={app ? `Edit ${app.name}` : 'New app'}
      submitLabel={app ? 'Save' : 'Create'}
      disabled={!name.trim() || !(Number(quota) > 0)}
      onClose={onClose}
      onSubmit={async () => {
        try {
          await api(app ? `/api/apps/${app.id}` : '/api/apps', { method: app ? 'PATCH' : 'POST', body })
          onSaved()
          return null
        } catch (err) {
          return failure(err)
        }
      }}
    >
      <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <Field
        label="Quota (US dollars)"
        help="What the app may spend in one period, at the estimated price of each model. Raising it lets a blocked app through at once."
        type="number"
        min="0"
        step="any"
        value={quota}
        onChange={(e) => setQuota(e.target.value)}
      />
      <Field
        label="Reset day of the month"
        help="Spending starts again from zero at midnight UTC on this day, 1 to 28."
        type="number"
        min="1"
        max="28"
        value={day}
        onChange={(e) => setDay(e.target.value)}
      />
    </FormDialog>
  )
}

function KeyDialog({ app, onClose, onMade }: { app: GatewayApp; onClose: () => void; onMade: (key: string) => void }) {
  const [label, setLabel] = useState('')
  return (
    <FormDialog
      title={`New key for ${app.name}`}
      submitLabel="Create key"
      disabled={!label.trim()}
      onClose={onClose}
      onSubmit={async () => {
        try {
          const made = await api<{ key: string }>(`/api/apps/${app.id}/keys`, {
            method: 'POST',
            body: { label: label.trim() },
          })
          onMade(made.key)
          return null
        } catch (err) {
          return failure(err)
        }
      }}
    >
      <Field
        label="Label"
        help="Tells this key apart, such as the machine or deployment using it."
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        autoFocus
      />
    </FormDialog>
  )
}
