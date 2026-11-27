/**
 * Incident dashboard — the signed-in landing page (OAuth returns to /home).
 * Lists only incidents where the caller has an active membership.
 */

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthOverlay, useAuth } from 'deepspace'
import { Badge, Button, EmptyState, Input, Label, Textarea } from '@/components/ui'
import { callAction, pendingInvite } from '../../incidents/api'
import { formatTime, SEVERITY_LABEL, SEVERITY_VARIANT, STATUS_VARIANT } from '../../incidents/format'
import { ConnectionBanner } from '../../incidents/components/ConnectionBanner'
import { controlClass, focusRing, wrapAnywhere } from '../../incidents/components/styles'
import { useIncident, useMyMemberships } from '../../incidents/hooks'
import { LIMITS, SEVERITIES, type MemberRole, type Severity } from '../../incidents/model'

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
  const { status, error, memberships } = useMyMemberships()
  const [creating, setCreating] = useState(false)
  // Keyboard users land back on "New incident" after cancelling the form.
  const newButton = useRef<HTMLButtonElement>(null)
  const [restoreFocus, setRestoreFocus] = useState(false)
  useEffect(() => {
    if (restoreFocus && !creating) {
      newButton.current?.focus()
      setRestoreFocus(false)
    }
  }, [restoreFocus, creating])
  const hasPendingInvite = pendingInvite.get() !== null

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <ConnectionBanner />
      {hasPendingInvite && (
        <div className="mb-6 rounded-lg border border-border bg-card p-4 text-sm" role="status">
          You have a pending incident invitation.{' '}
          <Link to="/invite" className={`font-medium underline underline-offset-4 ${focusRing}`}>
            Continue to join
          </Link>
        </div>
      )}

      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">Incidents</h1>
        {!creating && (
          <Button ref={newButton} onClick={() => setCreating(true)}>
            New incident
          </Button>
        )}
      </div>

      {creating && (
        <CreateIncidentForm
          onCancel={() => {
            setCreating(false)
            setRestoreFocus(true)
          }}
        />
      )}

      {status === 'loading' && <p className="text-sm text-muted-foreground">Loading incidents…</p>}
      {status === 'error' && (
        <p role="alert" className="text-sm text-destructive">
          Could not load incidents: {error ?? 'unknown error'}
        </p>
      )}
      {status === 'ready' && memberships.length === 0 && !creating && (
        <>
          <EmptyState
            title="No incidents yet"
            description="Create an incident, or open an invitation link from your commander."
            action={{ label: 'New incident', onClick: () => setCreating(true) }}
          />
          <SampleWalkthrough />
        </>
      )}

      {memberships.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card" data-testid="incident-list">
          {memberships.map((m) => (
            // One subscription per incident: mounting a row for a membership
            // that just arrived runs a fresh, authorized query (see hooks.ts).
            <IncidentRow key={m.recordId} incidentId={m.data.teamId} role={m.data.role} />
          ))}
        </ul>
      )}
    </div>
  )
}

function IncidentRow({ incidentId, role }: { incidentId: string; role: MemberRole }) {
  const { status, incident } = useIncident(incidentId)
  if (!incident) {
    return (
      <li className="p-4 text-sm text-muted-foreground">
        {status === 'loading' ? 'Loading…' : 'Incident unavailable'}
      </li>
    )
  }
  const d = incident.data
  return (
    <li>
      <Link
        to={`/incidents/${d.incidentId}`}
        className={`flex flex-col gap-1 p-4 hover:bg-secondary/50 sm:flex-row sm:items-center sm:justify-between ${focusRing}`}
      >
        <span className={`min-w-0 font-medium ${wrapAnywhere}`}>{d.title}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={SEVERITY_VARIANT[d.severity]}>{SEVERITY_LABEL[d.severity]}</Badge>
          <Badge variant={STATUS_VARIANT[d.status]}>{d.status}</Badge>
          <span>{role}</span>
          <span>Updated {formatTime(incident.updatedAt)}</span>
        </span>
      </Link>
    </li>
  )
}

/** Static guidance only: no shared writable demo data. */
function SampleWalkthrough() {
  return (
    <section aria-labelledby="walkthrough-heading" className="mt-6 rounded-lg border border-border bg-card p-4 text-sm">
      <h2 id="walkthrough-heading" className="mb-2 font-semibold">
        Try it with a fictional outage
      </h2>
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>Create “Checkout API returning 503s (fictional)” as SEV-2. You become the commander.</li>
        <li>Generate an invite link and open it in a second account. They join as a responder.</li>
        <li>Post findings from both windows. Each appears in the other without refreshing.</li>
        <li>Create an action item, assign it to the responder and have them mark it done.</li>
        <li>Resolve with a note. The room stays readable but becomes read-only.</li>
      </ol>
    </section>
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
          autoFocus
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
          className={`block h-9 px-2 ${controlClass}`}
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
