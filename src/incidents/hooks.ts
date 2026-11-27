/**
 * Read-side hooks. All data arrives through native `useQuery` subscriptions,
 * which the RecordRoom filters with 'team' RBAC before anything is sent.
 *
 * Defence in depth for stale caches: a client may still hold rows it could
 * read earlier (e.g. after being removed). Every view therefore gates on the
 * caller's OWN membership row (always readable to them: `ownerField: 'userId'`)
 * and hides incident data unless that row is `active`.
 */

import { useMemo } from 'react'
import { useAuth, useQuery, useRecordContext, useUserLookup } from 'deepspace'
import {
  COLLECTIONS,
  type ActionItemData,
  type IncidentData,
  type MembershipData,
  type TimelineEventData,
} from './model'

type Status = 'loading' | 'ready' | 'error'

function combine(...statuses: Status[]): Status {
  if (statuses.includes('error')) return 'error'
  if (statuses.includes('loading')) return 'loading'
  return 'ready'
}

/**
 * Dashboard step 1: the caller's active memberships, most recently changed first.
 *
 * Why the dashboard does NOT run one `useQuery('incidents')` for everything:
 * the SDK never re-runs an open query when the caller gains access (its
 * resubscribe trigger reads `UserId`, our column is `userId` — SDK_DISCOVERY
 * §13.3), so a newly joined incident would not appear until a reload. Our own
 * membership row DOES arrive live, so each membership mounts its own
 * per-incident subscription (`useIncident`), which is a fresh server query.
 */
export function useMyMemberships() {
  const { userId } = useAuth()
  const memberships = useQuery<MembershipData>(COLLECTIONS.members, { where: { userId: userId ?? '' } })
  return useMemo(() => {
    const active = memberships.records
      .filter((m) => m.data.status === 'active' && m.data.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return { status: memberships.status, error: memberships.error, memberships: active }
  }, [memberships, userId])
}

/** Dashboard step 2: one incident, subscribed by id. */
export function useIncident(incidentId: string) {
  const incident = useQuery<IncidentData>(COLLECTIONS.incidents, { where: { incidentId } })
  return { status: incident.status, error: incident.error, incident: incident.records[0] ?? null }
}

/** WebSocket state of the records room, for a "reconnecting" banner. */
export function useConnectionState() {
  return useRecordContext().status
}

/** Incident room: everything scoped to one incidentId. */
export function useIncidentRoom(incidentId: string) {
  const { userId } = useAuth()
  const { getName } = useUserLookup()
  const where = { incidentId }
  const incident = useQuery<IncidentData>(COLLECTIONS.incidents, { where })
  const members = useQuery<MembershipData>(COLLECTIONS.members, { where: { teamId: incidentId } })
  const timeline = useQuery<TimelineEventData>(COLLECTIONS.timeline, { where, orderBy: 'createdAt', orderDir: 'asc' })
  const actionItems = useQuery<ActionItemData>(COLLECTIONS.actionItems, { where, orderBy: 'createdAt', orderDir: 'asc' })

  return useMemo(() => {
    const me = members.records.find((m) => m.data.userId === userId) ?? null
    const hasAccess = me?.data.status === 'active'
    // Names come from membership rows (including removed members, so their
    // past timeline entries keep an author). The app roster is private, so
    // `getName` only resolves the caller themself — a fallback for rows
    // written before displayName existed.
    const names = new Map(members.records.map((m) => [m.data.userId, m.data.displayName]))
    const nameOf = (id: string) => names.get(id) || getName(id) || 'Unknown member'
    return {
      status: combine(incident.status, members.status, timeline.status, actionItems.status),
      error: incident.error ?? members.error ?? timeline.error ?? actionItems.error,
      /** False when not a member, removed, or the incident doesn't exist. */
      hasAccess: hasAccess && incident.records.length > 0,
      wasRemoved: me?.data.status === 'removed',
      incident: hasAccess ? (incident.records[0] ?? null) : null,
      me: hasAccess ? me : null,
      members: hasAccess ? members.records.filter((m) => m.data.status === 'active') : [],
      timeline: hasAccess ? timeline.records : [],
      actionItems: hasAccess ? actionItems.records : [],
      nameOf,
    }
  }, [incident, members, timeline, actionItems, userId, getName])
}
