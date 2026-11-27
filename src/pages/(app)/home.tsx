/**
 * Incident dashboard — the signed-in landing page (OAuth returns to /home).
 * Lists only incidents where the caller has an active membership.
 */

import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthOverlay, useAuth } from 'deepspace'
import { Badge, Button, EmptyState, Input, Label, Textarea } from '@/components/ui'
import { callAction, pendingInvite } from '../../incidents/api'
import { formatTime, SEVERITY_LABEL, SEVERITY_VARIANT, STATUS_VARIANT } from '../../incidents/format'
import { useMyIncidents } from '../../incidents/hooks'
import { LIMITS, SEVERITIES, type Severity } from '../../incidents/model'

export default function HomePage() {
  const { isSignedIn } = useAuth()
  const [showAuth, setShowAuth] = useState(false)

  if (!isSignedIn) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-20 text-center">
        <h1 className="text-2xl font-semibold">ResolveRoom</h1>
        <p className="text-sm text-muted-foreground">
          From incident to resolution, together. Sign in to see your incidents.
        </p>
        <Button onClick={() => setShowAuth(true)}>Sign in</Button>
        {showAuth && <AuthOverlay onClose={() => setShowAuth(false)} />}
      </div>
    )
  }
  return <Dashboard />
}

function Dashboard() {
  const { status, error, incidents } = useMyIncidents()
  const [creating, setCreating] = useState(false)
  const hasPendingInvite = pendingInvite.get() !== null

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      {hasPendingInvite && (
        <div className="mb-6 rounded-lg border border-border bg-card p-4 text-sm" role="status">
          You have a pending incident invitation.{' '}
          <Link to="/invite" className="font-medium underline underline-offset-4">
            Continue to join
          </Link>
        </div>
      )}

      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">Incidents</h1>
        {!creating && <Button onClick={() => setCreating(true)}>New incident</Button>}
      </div>

      {creating && <CreateIncidentForm onCancel={() => setCreating(false)} />}

      {status === 'loading' && <p className="text-sm text-muted-foreground">Loading incidents…</p>}
      {status === 'error' && (
        <p role="alert" className="text-sm text-destructive">
          Could not load incidents: {error ?? 'unknown error'}
        </p>
      )}
      {status === 'ready' && incidents.length === 0 && !creating && (
        <EmptyState
          title="No incidents yet"
          description="Create an incident, or open an invitation link from your commander. Use fictional data only."
          action={{ label: 'New incident', onClick: () => setCreating(true) }}
        />
      )}

      {incidents.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card" data-testid="incident-list">
          {incidents.map((r) => (
            <li key={r.recordId}>
              <Link
                to={`/incidents/${r.data.incidentId}`}
                className="flex flex-col gap-1 p-4 hover:bg-secondary/50 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="font-medium">{r.data.title}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant={SEVERITY_VARIANT[r.data.severity]}>{SEVERITY_LABEL[r.data.severity]}</Badge>
                  <Badge variant={STATUS_VARIANT[r.data.status]}>{r.data.status}</Badge>
                  <span>{r.role}</span>
                  <span>Updated {formatTime(r.updatedAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function CreateIncidentForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [severity, setSeverity] = useState<Severity>('SEV2')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One id per form instance: a retry after a network error is idempotent.
  const [requestId] = useState(() => crypto.randomUUID())

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    const res = await callAction<{ incidentId: string }>('create-incident', {
      title,
      description,
      severity,
      requestId,
    })
    setSubmitting(false)
    if (!res.ok) {
      setError(res.error) // inputs are preserved
      return
    }
    navigate(`/incidents/${res.data.incidentId}`)
  }

  return (
    <form onSubmit={submit} className="mb-8 space-y-4 rounded-lg border border-border bg-card p-4" aria-label="Create incident">
      <div className="space-y-1">
        <Label htmlFor="incident-title">Title</Label>
        <Input
          id="incident-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={LIMITS.titleMax}
          required
          placeholder="e.g. Checkout API returning 503s (fictional)"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="incident-description">Description</Label>
        <Textarea
          id="incident-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={LIMITS.descriptionMax}
          rows={3}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="incident-severity">Severity</Label>
        <select
          id="incident-severity"
          value={severity}
          onChange={(e) => setSeverity(e.target.value as Severity)}
          className="block h-9 rounded-md border border-border bg-background px-2 text-sm"
        >
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {SEVERITY_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={submitting || title.trim().length === 0}>
          {submitting ? 'Creating…' : 'Create incident'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
