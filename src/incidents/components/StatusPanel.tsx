/**
 * Commander controls for status and resolution. Rendered only when
 * `can(me, 'status.update' | 'incident.resolve')` and the room is not frozen;
 * the server re-checks role, transition and frozen state on every call.
 */

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Label, Textarea } from '@/components/ui'
import { callAction } from '../api'
import { LIMITS, type IncidentStatus } from '../model'
import { canTransition } from '../policy'

const NEXT: Partial<Record<IncidentStatus, { to: IncidentStatus; label: string }>> = {
  investigating: { to: 'mitigated', label: 'Mark mitigated' },
  mitigated: { to: 'investigating', label: 'Back to investigating' },
}

export function StatusPanel(props: { incidentId: string; status: IncidentStatus; canResolve: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resolving, setResolving] = useState(false)
  // Cancelling the resolve form returns keyboard focus to the button that opened it.
  const resolveButton = useRef<HTMLButtonElement>(null)
  const [restoreFocus, setRestoreFocus] = useState(false)
  useEffect(() => {
    if (restoreFocus && !resolving) {
      resolveButton.current?.focus()
      setRestoreFocus(false)
    }
  }, [restoreFocus, resolving])
  const next = NEXT[props.status]

  async function changeStatus(to: IncidentStatus) {
    setBusy(true)
    setError(null)
    const res = await callAction('update-status', { incidentId: props.incidentId, status: to })
    setBusy(false)
    if (!res.ok) setError(res.error)
  }

  return (
    <section aria-labelledby="status-heading" className="rounded-lg border border-border bg-card p-4" data-testid="status-panel">
      <h2 id="status-heading" className="mb-3 text-sm font-semibold">
        Status
      </h2>
      <div className="flex flex-wrap gap-2">
        {next && canTransition(props.status, next.to) && (
          <Button size="sm" variant="outline" onClick={() => changeStatus(next.to)} disabled={busy}>
            {busy ? 'Updating…' : next.label}
          </Button>
        )}
        {props.canResolve && !resolving && (
          <Button ref={resolveButton} size="sm" onClick={() => setResolving(true)} disabled={busy}>
            Resolve incident
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {resolving && (
        <ResolveForm
          incidentId={props.incidentId}
          onCancel={() => {
            setResolving(false)
            setRestoreFocus(true)
          }}
        />
      )}
    </section>
  )
}

function ResolveForm({ incidentId, onCancel }: { incidentId: string; onCancel: () => void }) {
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    // Safe to repeat: the server's unique `resolve:<id>` claim allows exactly one resolution.
    const res = await callAction('resolve-incident', { incidentId, resolutionNote: note })
    setSubmitting(false)
    if (!res.ok) setError(res.error) // note is preserved for retry
    // On success the incident subscription flips the room to read-only.
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2" aria-label="Resolve incident">
      <Label htmlFor="resolution-note">Resolution note (required)</Label>
      <Textarea
        id="resolution-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={LIMITS.bodyMax}
        rows={3}
        required
        autoFocus
        placeholder="What fixed it, and what is still unknown?"
      />
      <p className="text-xs text-muted-foreground">Resolving makes the room read-only. This cannot be undone.</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={submitting || note.trim().length === 0}>
          {submitting ? 'Resolving…' : 'Confirm resolution'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
