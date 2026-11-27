/**
 * Read-side hooks. All data arrives through native `useQuery` subscriptions,
 * which the RecordRoom filters with 'team' RBAC before anything is sent.
 *
 * Defence in depth for stale caches: a client may still hold rows it could
 * read earlier (e.g. after being removed). Every view therefore gates on the
 * caller's OWN membership row — always readable to them because they created
 * it — and hides incident data unless that row is `active`.
 */

import { useMemo } from 'react'
import { useAuth, useQuery } from 'deepspace'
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

/** Dashboard: incidents where the caller holds an active membership. */
export function useMyIncidents() {
  const { userId } = useAuth()
  const memberships = useQuery<MembershipData>(COLLECTIONS.members, { where: { userId: userId ?? '' } })
  const incidents = useQuery<IncidentData>(COLLECTIONS.incidents, { orderBy: 'updatedAt', orderDir: 'desc' })

  return useMemo(() => {
    const roleByIncident = new Map<string, MembershipData['role']>()
    for (const m of memberships.records) {
      if (m.data.status === 'active' && m.data.userId === userId) roleByIncident.set(m.data.teamId, m.data.role)
    }
    const visible = incidents.records
      .filter((r) => roleByIncident.has(r.data.incidentId))
      .map((r) => ({ ...r, role: roleByIncident.get(r.data.incidentId)! }))
    return {
      status: combine(memberships.status, incidents.status),
      error: memberships.error ?? incidents.error,
      incidents: visible,
    }
  }, [memberships, incidents, userId])
}

/** Incident room: everything scoped to one incidentId. */
export function useIncidentRoom(incidentId: string) {
  const { userId } = useAuth()
  const where = { incidentId }
  const incident = useQuery<IncidentData>(COLLECTIONS.incidents, { where })
  const members = useQuery<MembershipData>(COLLECTIONS.members, { where: { teamId: incidentId } })
  const timeline = useQuery<TimelineEventData>(COLLECTIONS.timeline, { where, orderBy: 'createdAt', orderDir: 'asc' })
  const actionItems = useQuery<ActionItemData>(COLLECTIONS.actionItems, { where, orderBy: 'createdAt', orderDir: 'asc' })

  return useMemo(() => {
    const me = members.records.find((m) => m.data.userId === userId) ?? null
    const hasAccess = me?.data.status === 'active'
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
    }
  }, [incident, members, timeline, actionItems, userId])
}
