/**
 * Authorization and state-transition policy — pure functions, no I/O.
 *
 * The server actions are the enforcement point (they call these); the UI
 * calls the same functions only to decide which controls to show. Hiding a
 * control is never the security boundary.
 */

import type {
  ActionItemData,
  IncidentData,
  IncidentStatus,
  InviteData,
  MemberRole,
  MembershipData,
} from './model'

export type Capability =
  | 'incident.read'
  | 'finding.create'
  | 'invite.create'
  | 'member.remove'
  | 'status.update'
  | 'incident.resolve'
  | 'action.create'
  | 'action.assign_any'
  | 'action.update_any'

const ROLE_CAPABILITIES: Record<MemberRole, ReadonlySet<Capability>> = {
  commander: new Set<Capability>([
    'incident.read',
    'finding.create',
    'invite.create',
    'member.remove',
    'status.update',
    'incident.resolve',
    'action.create',
    'action.assign_any',
    'action.update_any',
  ]),
  responder: new Set<Capability>(['incident.read', 'finding.create', 'action.create']),
}

/** A removed or missing membership has no capabilities at all. */
export function can(membership: Pick<MembershipData, 'role' | 'status'> | null, capability: Capability): boolean {
  if (!membership || membership.status !== 'active') return false
  return ROLE_CAPABILITIES[membership.role].has(capability)
}

/** A resolved incident is read-only for the MVP. */
export function isFrozen(incident: Pick<IncidentData, 'status'>): boolean {
  return incident.status === 'resolved'
}

/**
 * Manual status changes. `resolved` is reachable only through the dedicated
 * resolve operation (it needs a note and an idempotent claim), never here.
 */
const MANUAL_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  investigating: ['mitigated'],
  mitigated: ['investigating'],
  resolved: [],
}

export function canTransition(from: IncidentStatus, to: IncidentStatus): boolean {
  return MANUAL_TRANSITIONS[from].includes(to)
}

/**
 * Who may be named as assignee when creating an action item.
 * Commanders may assign any active member; responders only themselves.
 */
export function canAssign(
  actor: Pick<MembershipData, 'role' | 'status' | 'userId'>,
  assigneeId: string | undefined,
): boolean {
  if (!can(actor, 'action.create')) return false
  if (!assigneeId || assigneeId === actor.userId) return true
  return can(actor, 'action.assign_any')
}

/**
 * Updating an existing action item: commanders may change anything;
 * responders may only change the status of items assigned to them.
 */
export function canUpdateActionItem(
  actor: Pick<MembershipData, 'role' | 'status' | 'userId'>,
  item: Pick<ActionItemData, 'assigneeId'>,
  change: { reassign: boolean },
): boolean {
  if (can(actor, 'action.update_any')) return true
  if (!can(actor, 'incident.read')) return false
  return !change.reassign && item.assigneeId === actor.userId
}

export type InviteCheck =
  | { ok: true; resumed: boolean }
  | { ok: false; reason: 'invite_used' | 'invite_expired' }

/**
 * Whether `userId` may redeem this invite now. A caller who already claimed
 * it (a retry after a partial failure) may resume even after expiry.
 */
export function checkInvite(invite: Pick<InviteData, 'expiresAt' | 'usedBy'>, userId: string, now: Date): InviteCheck {
  if (invite.usedBy) {
    return invite.usedBy === userId ? { ok: true, resumed: true } : { ok: false, reason: 'invite_used' }
  }
  const expiresAt = Date.parse(invite.expiresAt)
  if (!Number.isFinite(expiresAt) || now.getTime() >= expiresAt) return { ok: false, reason: 'invite_expired' }
  return { ok: true, resumed: false }
}
