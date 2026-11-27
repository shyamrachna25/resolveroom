/**
 * ResolveRoom collections.
 *
 * Security model (see docs/SDK_DISCOVERY.md §2–4):
 * - READS: native 'team' RBAC. A row is readable by its creator, or by anyone
 *   with an `active` team_members row whose teamId equals the row's teamField.
 *   The RecordRoom applies this in SQL for queries and per socket for every
 *   broadcast, so outsiders never receive incident rows.
 * - WRITES: no client role may create/update/delete anything. Every mutation
 *   goes through an authenticated server action (src/actions/incidents.ts),
 *   which is where commander/responder rules and state transitions live.
 * - `admin` (the app owner) deliberately gets the same rules — the owner's
 *   account is not a back door into other teams' incidents.
 * - Rows are written by a SYSTEM identity (src/server/incidents/system-tools.ts),
 *   so the SDK's built-in "creator can always read" clause never applies to a
 *   person: removal revokes server-side read access completely.
 *
 * `teamField` is an explicit `incidentId` column everywhere — never the
 * special `_rowId`, which the SDK's per-record check does not resolve.
 */

import type { CollectionSchema, RolePermissions } from 'deepspace/schema'
import {
  ACTION_ITEM_STATUSES,
  COLLECTIONS,
  INCIDENT_STATUSES,
  LIMITS,
  MEMBER_ROLES,
  MEMBER_STATUSES,
  SEVERITIES,
  TIMELINE_TYPES,
} from '../incidents/model'

const TEAM_READ_ONLY: RolePermissions = { read: 'team', create: false, update: false, delete: false }
const NO_ACCESS: RolePermissions = { read: false, create: false, update: false, delete: false }

/** Same rules for every signed-in role; signed-out ('*') sees nothing. */
const teamReadOnly: Record<string, RolePermissions> = {
  viewer: TEAM_READ_ONLY,
  member: TEAM_READ_ONLY,
  admin: TEAM_READ_ONLY,
  '*': NO_ACCESS,
}

const select = (options: readonly string[]) => ({ kind: 'select' as const, options: [...options] })

export const incidentsSchema: CollectionSchema = {
  name: COLLECTIONS.incidents,
  columns: [
    { name: 'incidentId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'title', storage: 'text', interpretation: 'plain', required: true, maxLength: LIMITS.titleMax },
    { name: 'description', storage: 'text', interpretation: 'plain', maxLength: LIMITS.descriptionMax },
    { name: 'severity', storage: 'text', interpretation: select(SEVERITIES), required: true },
    { name: 'status', storage: 'text', interpretation: select(INCIDENT_STATUSES), required: true },
    // Set by the server from the verified caller (see system-tools.ts for why not userBound).
    { name: 'commanderId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'resolutionNote', storage: 'text', interpretation: 'plain', maxLength: LIMITS.bodyMax },
    { name: 'resolvedAt', storage: 'text', interpretation: 'plain' },
  ],
  uniqueOn: ['incidentId'],
  teamField: 'incidentId',
  permissions: teamReadOnly,
}

export const teamMembersSchema: CollectionSchema = {
  name: COLLECTIONS.members,
  columns: [
    { name: 'teamId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    // Set by the server from the verified caller; clients cannot write.
    { name: 'userId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'role', storage: 'text', interpretation: select(MEMBER_ROLES), required: true },
    { name: 'status', storage: 'text', interpretation: select(MEMBER_STATUSES), required: true },
    // Server-copied from the member's own users row when they join, so co-members
    // see names without the app-wide user roster (users.roster = 'read-policy').
    { name: 'displayName', storage: 'text', interpretation: 'plain', maxLength: LIMITS.displayNameMax },
  ],
  uniqueOn: ['teamId', 'userId'],
  teamField: 'teamId',
  // A member's OWN membership row stays visible to them (live) after removal,
  // so their client learns it was removed. It reveals only their own
  // teamId/role/status. Every other collection has no owner: rows are written
  // by the system identity, so no human is ever their "creator".
  ownerField: 'userId',
  permissions: teamReadOnly,
}

export const timelineEventsSchema: CollectionSchema = {
  name: COLLECTIONS.timeline,
  columns: [
    { name: 'incidentId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'authorId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'type', storage: 'text', interpretation: select(TIMELINE_TYPES), required: true, immutable: true },
    { name: 'body', storage: 'text', interpretation: 'plain', maxLength: LIMITS.bodyMax },
    // Unique when present (NULLs never collide). Used as an atomic claim for
    // one-time operations: invite redemption, resolution, incident creation.
    { name: 'dedupeKey', storage: 'text', interpretation: 'plain', immutable: true },
  ],
  uniqueOn: ['dedupeKey'],
  teamField: 'incidentId',
  permissions: teamReadOnly,
}

export const actionItemsSchema: CollectionSchema = {
  name: COLLECTIONS.actionItems,
  columns: [
    { name: 'incidentId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'title', storage: 'text', interpretation: 'plain', required: true, maxLength: LIMITS.actionTitleMax },
    { name: 'assigneeId', storage: 'text', interpretation: 'plain' },
    { name: 'status', storage: 'text', interpretation: select(ACTION_ITEM_STATUSES), required: true },
    { name: 'completedAt', storage: 'text', interpretation: 'plain' },
    { name: 'completedBy', storage: 'text', interpretation: 'plain' },
  ],
  teamField: 'incidentId',
  permissions: teamReadOnly,
}

/** Server-only: no role can read invites, so token hashes never reach a socket. */
export const invitesSchema: CollectionSchema = {
  name: COLLECTIONS.invites,
  columns: [
    { name: 'incidentId', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'tokenHash', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'role', storage: 'text', interpretation: select(MEMBER_ROLES), required: true, immutable: true },
    { name: 'expiresAt', storage: 'text', interpretation: 'plain', required: true, immutable: true },
    { name: 'usedBy', storage: 'text', interpretation: 'plain' },
    { name: 'usedAt', storage: 'text', interpretation: 'plain' },
  ],
  uniqueOn: ['tokenHash'],
  permissions: { viewer: NO_ACCESS, member: NO_ACCESS, admin: NO_ACCESS, '*': NO_ACCESS },
}

export const incidentSchemas: CollectionSchema[] = [
  incidentsSchema,
  teamMembersSchema,
  timelineEventsSchema,
  actionItemsSchema,
  invitesSchema,
]
