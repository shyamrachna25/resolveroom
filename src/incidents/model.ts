/**
 * ResolveRoom domain model — shared by the worker (actions) and the browser.
 *
 * Pure constants and types only: no SDK, no I/O. The schemas in
 * src/schemas/incident-schemas.ts and the policy in ./policy.ts are built on
 * these so a rename happens in exactly one place.
 */

export const COLLECTIONS = {
  incidents: 'incidents',
  /** Name is fixed by the SDK: 'team' RBAC resolves membership from it. */
  members: 'team_members',
  timeline: 'timeline_events',
  actionItems: 'action_items',
  invites: 'invites',
} as const

export const SEVERITIES = ['SEV1', 'SEV2', 'SEV3'] as const
export type Severity = (typeof SEVERITIES)[number]

export const INCIDENT_STATUSES = ['investigating', 'mitigated', 'resolved'] as const
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number]

export const MEMBER_ROLES = ['commander', 'responder'] as const
export type MemberRole = (typeof MEMBER_ROLES)[number]

/** `active` is the only status the SDK's 'team' check accepts (besides NULL). */
export const MEMBER_STATUSES = ['active', 'removed'] as const
export type MemberStatus = (typeof MEMBER_STATUSES)[number]

export const TIMELINE_TYPES = [
  'incident_created',
  'finding',
  'status_change',
  'member_joined',
  'member_removed',
  'action_created',
  'action_updated',
  'resolved',
] as const
export type TimelineType = (typeof TIMELINE_TYPES)[number]

export const ACTION_ITEM_STATUSES = ['open', 'done'] as const
export type ActionItemStatus = (typeof ACTION_ITEM_STATUSES)[number]

export const LIMITS = {
  titleMax: 120,
  descriptionMax: 2000,
  bodyMax: 2000,
  actionTitleMax: 200,
  displayNameMax: 80,
  /** Outstanding (unused, unexpired) invites per incident. */
  activeInvitesMax: 10,
} as const

/** 72 hours. */
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000

/** Record payloads as stored (record.data). Audit fields come from the server. */
export interface IncidentData {
  /** Equals the record's own id; the `teamField` for incident RBAC. */
  incidentId: string
  title: string
  description?: string
  severity: Severity
  status: IncidentStatus
  /** Set by the server from the verified caller. */
  commanderId: string
  resolutionNote?: string
  resolvedAt?: string
}

export interface MembershipData {
  /** = incidentId. Column name required by the SDK's team RBAC. */
  teamId: string
  /** Set by the server from the verified caller. */
  userId: string
  role: MemberRole
  status: MemberStatus
  /** Copied server-side from the member's users row at join time. */
  displayName?: string
}

export interface TimelineEventData {
  incidentId: string
  /** Set by the server from the verified caller. */
  authorId: string
  type: TimelineType
  body?: string
  /** Server-chosen idempotency key, unique per collection (`uniqueOn`). */
  dedupeKey?: string
}

export interface ActionItemData {
  incidentId: string
  title: string
  assigneeId?: string
  status: ActionItemStatus
  completedAt?: string
  completedBy?: string
}

/** Server-only. Never readable by any client role. */
export interface InviteData {
  incidentId: string
  /** SHA-256 hex of the raw token. The raw token is never stored. */
  tokenHash: string
  role: MemberRole
  expiresAt: string
  usedBy?: string
  usedAt?: string
}
