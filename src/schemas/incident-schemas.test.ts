/**
 * Read-side authorization, evaluated with the SDK's OWN permission engine
 * (`canRead` / `lintSchemas` exported from deepspace/worker 0.44.2) against
 * our real schemas. This is the function the RecordRoom runs per socket on
 * every broadcast (worker.js `recordMatchesSubscription`).
 */

import { describe, expect, it } from 'vitest'
import { canRead, lintSchemas } from 'deepspace/worker'
import type { CollectionSchema } from 'deepspace/schema'
import { schemas } from '../schemas'
import { incidentsSchema, invitesSchema, teamMembersSchema, timelineEventsSchema } from './incident-schemas'
import { SYSTEM_WRITER_ID } from '../server/incidents/system-tools'

type Ctx = { isTeamMember: (teamId: string, userId: string) => boolean }
const activeMembers = new Set(['inc_1:commander', 'inc_1:responder'])
const ctx: Ctx = { isTeamMember: (teamId, userId) => activeMembers.has(`${teamId}:${userId}`) }

const record = (data: Record<string, unknown>, createdBy = 'commander') => ({
  recordId: 'r1',
  data,
  createdBy,
  createdAt: '',
  updatedAt: '',
})

const ROLES = ['viewer', 'member', 'admin'] as const

describe('schema lint', () => {
  it('raises no SDK warnings for the full schema set', () => {
    expect(lintSchemas(schemas)).toEqual([])
  })
})

describe("'team' read rule", () => {
  const incident = record({ incidentId: 'inc_1', title: 'x' })

  it('admits active members in every role', () => {
    for (const role of ROLES) {
      expect(canRead(incidentsSchema, role, incident, 'responder', ctx)).toBe(true)
      expect(canRead(timelineEventsSchema, role, record({ incidentId: 'inc_1' }), 'responder', ctx)).toBe(true)
    }
  })

  it('denies outsiders, including the app owner/admin, and signed-out callers', () => {
    for (const role of ROLES) expect(canRead(incidentsSchema, role, incident, 'outsider', ctx)).toBe(false)
    expect(canRead(incidentsSchema, '*', incident, undefined as unknown as string, ctx)).toBe(false)
  })

  it('denies a removed member (membership no longer active)', () => {
    const removedCtx: Ctx = { isTeamMember: (t, u) => t === 'inc_1' && u === 'commander' }
    expect(canRead(incidentsSchema, 'member', incident, 'responder', removedCtx)).toBe(false)
  })

  it('SDK owner clause: a row CREATED BY a person stays readable to them without membership', () => {
    // Why actions write as the system identity: this is the leak observed at runtime.
    const authoredByUser = record({ incidentId: 'inc_1', body: 'my finding' }, 'removed_user')
    expect(canRead(timelineEventsSchema, 'member', authoredByUser, 'removed_user', { isTeamMember: () => false })).toBe(true)
  })

  it('rows written by the system identity are NOT readable by their former author once removed', () => {
    const systemWritten = record({ incidentId: 'inc_1', authorId: 'removed_user', body: 'my finding' }, SYSTEM_WRITER_ID)
    for (const role of ROLES) {
      expect(canRead(timelineEventsSchema, role, systemWritten, 'removed_user', { isTeamMember: () => false })).toBe(false)
      expect(canRead(incidentsSchema, role, record({ incidentId: 'inc_1' }, SYSTEM_WRITER_ID), 'removed_user', { isTeamMember: () => false })).toBe(false)
    }
  })

  it("a removed member can see only their OWN membership row (ownerField: 'userId')", () => {
    const none = { isTeamMember: () => false }
    const own = record({ teamId: 'inc_1', userId: 'removed_user', role: 'responder', status: 'removed' }, SYSTEM_WRITER_ID)
    const other = record({ teamId: 'inc_1', userId: 'commander', role: 'commander', status: 'active' }, SYSTEM_WRITER_ID)
    expect(canRead(teamMembersSchema, 'member', own, 'removed_user', none)).toBe(true)
    expect(canRead(teamMembersSchema, 'member', other, 'removed_user', none)).toBe(false)
  })

  it('members can see co-members; outsiders cannot', () => {
    const membership = record({ teamId: 'inc_1', userId: 'responder', role: 'responder', status: 'active' }, 'responder')
    expect(canRead(teamMembersSchema, 'member', membership, 'commander', ctx)).toBe(true)
    expect(canRead(teamMembersSchema, 'member', membership, 'outsider', ctx)).toBe(false)
  })

  it('invites are unreadable by every role, even their creator', () => {
    const inv = record({ incidentId: 'inc_1', tokenHash: 'abc' }, 'commander')
    for (const role of [...ROLES, '*']) expect(canRead(invitesSchema, role, inv, 'commander', ctx)).toBe(false)
  })
})

describe("SDK hypothesis: teamField '_rowId' in per-record checks", () => {
  // The SQL query path special-cases '_rowId' (worker.js ~L2246) but
  // canRead reads record.data[teamField] (~L659), and data has no _rowId.
  const rowIdSchema: CollectionSchema = { ...incidentsSchema, name: 'rowid_probe', teamField: '_rowId' }

  it('REPRODUCED: an active member of team "r1" is denied by canRead when teamField is _rowId', () => {
    const memberOfRow: Ctx = { isTeamMember: (teamId, userId) => teamId === 'r1' && userId === 'responder' }
    const rec = record({ title: 'x' })
    expect(canRead(rowIdSchema, 'member', rec, 'responder', memberOfRow)).toBe(false)
    // With an explicit column carrying the same id, the same member is admitted.
    const explicit: CollectionSchema = { ...incidentsSchema, teamField: 'incidentId' }
    expect(canRead(explicit, 'member', record({ incidentId: 'r1' }), 'responder', memberOfRow)).toBe(true)
  })
})
