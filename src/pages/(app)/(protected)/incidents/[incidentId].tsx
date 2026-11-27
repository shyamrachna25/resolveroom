/**
 * Incident room. Data arrives over native subscriptions (useIncidentRoom);
 * every write is a server action. Controls are shown per `can(...)`, but the
 * server re-checks everything — hiding a button is not authorization.
 */

import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Badge, Button, Label, Textarea } from '@/components/ui'
import { callAction, inviteLink } from '../../../../incidents/api'
import { ActionItemsPanel } from '../../../../incidents/components/ActionItemsPanel'
import { ConnectionBanner } from '../../../../incidents/components/ConnectionBanner'
import { StatusPanel } from '../../../../incidents/components/StatusPanel'
import { controlClass, focusRing, wrapAnywhere } from '../../../../incidents/components/styles'
import { formatTime, SEVERITY_LABEL, SEVERITY_VARIANT, STATUS_VARIANT } from '../../../../incidents/format'
import { useIncidentRoom } from '../../../../incidents/hooks'
import { LIMITS, type TimelineEventData } from '../../../../incidents/model'
import { can, isFrozen } from '../../../../incidents/policy'

export default function IncidentRoomPage() {
  const { incidentId = '' } = useParams()
  const room = useIncidentRoom(incidentId)
  const nameOf = room.nameOf

  if (room.status === 'loading') {
    return <p className="p-8 text-sm text-muted-foreground">Loading incident…</p>
  }
  if (room.status === 'error') {
    return (
      <p role="alert" className="p-8 text-sm text-destructive">
        Could not load this incident: {room.error ?? 'unknown error'}
      </p>
    )
  }
  if (!room.hasAccess || !room.incident || !room.me) {
    return (
      <div className="mx-auto max-w-md px-6 py-20 text-center" data-testid="incident-no-access">
        <h1 className="text-lg font-semibold">
          {room.wasRemoved ? 'You were removed from this incident' : 'Incident not found'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {room.wasRemoved
            ? 'Ask the incident commander for a new invitation if you still need access.'
            : 'It does not exist, or you do not have access to it.'}
        </p>
        <Link to="/home" className={`mt-6 inline-block text-sm underline underline-offset-4 ${focusRing}`}>
          Back to incidents
        </Link>
      </div>
    )
  }

  const incident = room.incident.data
  const me = room.me.data
  const frozen = isFrozen(incident)

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <ConnectionBanner />
      <Link to="/home" className={`text-sm text-muted-foreground underline-offset-4 hover:underline ${focusRing}`}>
        ← Incidents
      </Link>

      <header className="mt-3 mb-6 space-y-2">
        <h1 className={`text-xl font-semibold ${wrapAnywhere}`} data-testid="incident-title">
          {incident.title}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant={SEVERITY_VARIANT[incident.severity]}>{SEVERITY_LABEL[incident.severity]}</Badge>
          <Badge variant={STATUS_VARIANT[incident.status]} data-testid="incident-status">
            {incident.status}
          </Badge>
          <span className="text-muted-foreground" data-testid="my-role">
            You are the {me.role}
          </span>
        </div>
        {incident.description && (
          <p className={`whitespace-pre-wrap text-sm text-muted-foreground ${wrapAnywhere}`}>{incident.description}</p>
        )}
        {frozen && (
          <p className="rounded-md border border-border bg-card p-3 text-sm" role="status" data-testid="frozen-banner">
            Resolved {formatTime(incident.resolvedAt)} — this room is read-only.
            {incident.resolutionNote && <span className={`block whitespace-pre-wrap ${wrapAnywhere}`}>Note: {incident.resolutionNote}</span>}
          </p>
        )}
        {!frozen && can(me, 'status.update') && (
          <StatusPanel incidentId={incidentId} status={incident.status} canResolve={can(me, 'incident.resolve')} />
        )}
      </header>

      {/* Mobile: timeline, then action items, then members (DOM order). */}
      {/* minmax(0, …) + min-w-0: long unbroken text must wrap, not widen the column. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="timeline-heading" className="min-w-0">
          <h2 id="timeline-heading" className="mb-3 text-sm font-semibold">
            Timeline
          </h2>
          {!frozen && can(me, 'finding.create') && <FindingForm incidentId={incidentId} />}
          {room.timeline.length === 0 ? (
            <p className="text-sm text-muted-foreground">No events yet.</p>
          ) : (
            // Polite live region: screen readers announce new entries from other members.
            <ol className="space-y-3" data-testid="timeline" aria-live="polite" aria-relevant="additions">
              {room.timeline.map((e) => (
                <li key={e.recordId} className="rounded-md border border-border bg-card p-3 text-sm">
                  <div className={`mb-1 flex flex-wrap gap-2 text-xs text-muted-foreground ${wrapAnywhere}`}>
                    <span className="font-medium text-foreground">{nameOf(e.data.authorId)}</span>
                    <span>{describeEvent(e.data, nameOf)}</span>
                    <time dateTime={e.createdAt}>{formatTime(e.createdAt)}</time>
                  </div>
                  {e.data.type === 'finding' || e.data.type === 'resolved' ? (
                    <p className={`whitespace-pre-wrap ${wrapAnywhere}`}>{e.data.body}</p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="min-w-0 space-y-6">
          <ActionItemsPanel
            incidentId={incidentId}
            items={room.actionItems}
            me={me}
            members={room.members.map((m) => m.data)}
            frozen={frozen}
            nameOf={nameOf}
          />
          <MembersPanel
            incidentId={incidentId}
            members={room.members.map((m) => ({ userId: m.data.userId, role: m.data.role }))}
            canRemove={!frozen && can(me, 'member.remove')}
            selfId={me.userId}
            nameOf={nameOf}
          />
          {!frozen && can(me, 'invite.create') && <InvitePanel incidentId={incidentId} />}
        </aside>
      </div>
    </div>
  )
}

function describeEvent(e: TimelineEventData, nameOf: (id: string) => string): string {
  switch (e.type) {
    case 'incident_created':
      return 'opened the incident'
    case 'finding':
      return 'posted a finding'
    case 'status_change':
      return `changed status ${e.body ?? ''}`
    case 'member_joined':
      return 'joined as responder'
    case 'member_removed':
      return `removed ${e.body ? nameOf(e.body) : 'a member'}`
    case 'action_created':
      return `created action “${e.body ?? ''}”`
    case 'action_updated':
      return `updated action “${e.body ?? ''}”`
    case 'resolved':
      return 'resolved the incident'
  }
}

function FindingForm({ incidentId }: { incidentId: string }) {
  const [body, setBody] = useState('')
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    const res = await callAction('add-finding', { incidentId, body, requestId })
    setSubmitting(false)
    if (!res.ok) {
      setError(res.error) // keep the unsent text; same requestId on retry
      return
    }
    setBody('')
    setRequestId(crypto.randomUUID())
  }

  return (
    <form onSubmit={submit} className="mb-4 space-y-2" aria-label="Post a finding">
      <Label htmlFor="finding-body" className="sr-only">
        Finding
      </Label>
      <Textarea
        id="finding-body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={LIMITS.bodyMax}
        rows={3}
        placeholder="What did you find?"
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" disabled={submitting || body.trim().length === 0}>
        {submitting ? 'Posting…' : 'Post finding'}
      </Button>
    </form>
  )
}

function MembersPanel(props: {
  incidentId: string
  members: { userId: string; role: string }[]
  canRemove: boolean
  selfId: string
  nameOf: (id: string) => string
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function remove(userId: string) {
    setBusy(userId)
    setError(null)
    const res = await callAction('remove-member', { incidentId: props.incidentId, userId })
    setBusy(null)
    if (!res.ok) setError(res.error)
  }

  return (
    <section aria-labelledby="members-heading" className="rounded-lg border border-border bg-card p-4">
      <h2 id="members-heading" className="mb-3 text-sm font-semibold">
        Members ({props.members.length})
      </h2>
      <ul className="space-y-2 text-sm" data-testid="member-list">
        {props.members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-2">
            <span className={`min-w-0 ${wrapAnywhere}`}>
              {props.nameOf(m.userId)}
              {m.userId === props.selfId && ' (you)'}
              <span className="ml-1 text-xs text-muted-foreground">{m.role}</span>
            </span>
            {props.canRemove && m.role !== 'commander' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => remove(m.userId)}
                disabled={busy !== null}
                aria-label={`Remove ${props.nameOf(m.userId)}`}
              >
                {busy === m.userId ? 'Removing…' : 'Remove'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}

function InvitePanel({ incidentId }: { incidentId: string }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  async function generate() {
    setBusy(true)
    setError(null)
    setCopied(false)
    const res = await callAction<{ token: string; expiresAt: string }>('create-invite', { incidentId })
    setBusy(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    setLink({ url: inviteLink(res.data.token), expiresAt: res.data.expiresAt })
  }

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
    } catch {
      setError('Copy failed — select the link and copy it manually.')
    }
  }

  return (
    <section aria-labelledby="invite-heading" className="rounded-lg border border-border bg-card p-4">
      <h2 id="invite-heading" className="mb-2 text-sm font-semibold">
        Invite a responder
      </h2>
      <p className="mb-3 text-xs text-muted-foreground">
        Single-use link, valid 72 hours. Anyone signed in who opens it joins as a responder — share it privately.
      </p>
      <Button size="sm" onClick={generate} disabled={busy}>
        {busy ? 'Generating…' : link ? 'Generate another link' : 'Generate invite link'}
      </Button>
      {link && (
        <div className="mt-3 space-y-2">
          <label htmlFor="invite-link" className="sr-only">
            Invitation link
          </label>
          <input
            id="invite-link"
            readOnly
            value={link.url}
            onFocus={(e) => e.currentTarget.select()}
            className={`w-full px-2 py-1 font-mono text-xs ${controlClass}`}
            data-testid="invite-link"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <span className="text-xs text-muted-foreground">Expires {formatTime(link.expiresAt)}</span>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
