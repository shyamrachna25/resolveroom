/**
 * Action items: list, create, assign, complete. Which controls appear comes
 * from the same policy functions the server enforces (`canAssign`,
 * `canUpdateActionItem`); the server re-checks every request.
 */

import { useState, type FormEvent } from 'react'
import type { RecordData } from 'deepspace'
import { Badge, Button, Input, Label } from '@/components/ui'
import { callAction } from '../api'
import { LIMITS, type ActionItemData, type MembershipData } from '../model'
import { can, canUpdateActionItem } from '../policy'
import { controlClass, wrapAnywhere } from './styles'

interface Props {
  incidentId: string
  items: RecordData<ActionItemData>[]
  me: MembershipData
  members: MembershipData[]
  frozen: boolean
  nameOf: (id: string) => string
}

export function ActionItemsPanel({ incidentId, items, me, members, frozen, nameOf }: Props) {
  return (
    <section aria-labelledby="actions-heading" className="rounded-lg border border-border bg-card p-4">
      <h2 id="actions-heading" className="mb-3 text-sm font-semibold">
        Action items ({items.filter((i) => i.data.status === 'done').length}/{items.length} done)
      </h2>
      {items.length === 0 ? (
        <p className="mb-3 text-sm text-muted-foreground">No action items yet.</p>
      ) : (
        <ul className="mb-3 space-y-3" data-testid="action-items">
          {items.map((item) => (
            <ActionItemRow key={item.recordId} item={item} me={me} members={members} frozen={frozen} nameOf={nameOf} />
          ))}
        </ul>
      )}
      {!frozen && can(me, 'action.create') && <CreateActionItemForm incidentId={incidentId} me={me} members={members} nameOf={nameOf} />}
    </section>
  )
}

function ActionItemRow(props: {
  item: RecordData<ActionItemData>
  me: MembershipData
  members: MembershipData[]
  frozen: boolean
  nameOf: (id: string) => string
}) {
  const { item, me, members, frozen, nameOf } = props
  const d = item.data
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const done = d.status === 'done'
  const canToggle = !frozen && canUpdateActionItem(me, d, { reassign: false })
  const canReassign = !frozen && canUpdateActionItem(me, d, { reassign: true })

  async function update(patch: { status?: 'open' | 'done'; assigneeId?: string | null }) {
    setBusy(true)
    setError(null)
    const res = await callAction('update-action-item', { actionItemId: item.recordId, ...patch })
    setBusy(false)
    if (!res.ok) setError(res.error)
  }

  return (
    <li className="space-y-1 text-sm" data-testid="action-item">
      <div className="flex items-start justify-between gap-2">
        <span className={`min-w-0 ${wrapAnywhere} ${done ? 'text-muted-foreground line-through' : ''}`}>{d.title}</span>
        <Badge variant={done ? 'success' : 'secondary'} data-testid="action-item-status">
          {d.status}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {canReassign ? (
          <>
            <label htmlFor={`assignee-${item.recordId}`} className="sr-only">
              Assignee for {d.title}
            </label>
            <select
              id={`assignee-${item.recordId}`}
              value={d.assigneeId ?? ''}
              disabled={busy}
              onChange={(e) => update({ assigneeId: e.target.value || null })}
              className={`h-8 max-w-full px-1 text-xs ${controlClass}`}
            >
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {nameOf(m.userId)}
                </option>
              ))}
            </select>
          </>
        ) : (
          <span>{d.assigneeId ? `Assigned to ${nameOf(d.assigneeId)}` : 'Unassigned'}</span>
        )}
        {done && d.completedBy && <span>Done by {nameOf(d.completedBy)}</span>}
        {canToggle && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => update({ status: done ? 'open' : 'done' })}
            aria-label={`${done ? 'Reopen' : 'Mark done'}: ${d.title}`}
          >
            {busy ? 'Saving…' : done ? 'Reopen' : 'Mark done'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}

function CreateActionItemForm(props: {
  incidentId: string
  me: MembershipData
  members: MembershipData[]
  nameOf: (id: string) => string
}) {
  const { incidentId, me, members, nameOf } = props
  // Commanders may assign anyone; responders only themselves (or nobody).
  const assignable = can(me, 'action.assign_any') ? members : members.filter((m) => m.userId === me.userId)
  const [title, setTitle] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    const res = await callAction('create-action-item', {
      incidentId,
      title,
      requestId, // same id on retry → the server returns the existing item
      ...(assigneeId ? { assigneeId } : {}),
    })
    setSubmitting(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    setTitle('')
    setAssigneeId('')
    setRequestId(crypto.randomUUID())
  }

  return (
    <form onSubmit={submit} className="space-y-2 border-t border-border pt-3" aria-label="Add action item">
      <div className="space-y-1">
        <Label htmlFor="action-title">New action item</Label>
        <Input
          id="action-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={LIMITS.actionTitleMax}
          placeholder="e.g. Roll back resolver config (fictional)"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="action-assignee">Assignee</Label>
        <select
          id="action-assignee"
          value={assigneeId}
          onChange={(e) => setAssigneeId(e.target.value)}
          className={`block h-9 w-full px-2 ${controlClass}`}
        >
          <option value="">Unassigned</option>
          {assignable.map((m) => (
            <option key={m.userId} value={m.userId}>
              {nameOf(m.userId)}
              {m.userId === me.userId ? ' (you)' : ''}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="sm" disabled={submitting || title.trim().length === 0}>
        {submitting ? 'Adding…' : 'Add action item'}
      </Button>
    </form>
  )
}
