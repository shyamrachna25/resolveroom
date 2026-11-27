/**
 * Action-level authorization and concurrency tests, against FakeStore (an
 * in-memory model of the RecordRoom write semantics — see its header).
 */

import { beforeEach, describe, expect, it } from 'vitest'
import type { ActionHandler, ActionResult } from 'deepspace/worker'
import type { Env } from '../../worker'
import { schemas } from '../schemas'
import { COLLECTIONS, type InviteData } from '../incidents/model'
import { FakeStore } from '../server/incidents/fake-tools.test-helper'
import { SYSTEM_WRITER_ID } from '../server/incidents/system-tools'
import { buildIncidentActions } from './incidents'

// Production wiring: every record write acts as the system identity.
const incidentActions = buildIncidentActions(() => store.toolsFor(SYSTEM_WRITER_ID))

const COMMANDER = 'user_commander'
const RESPONDER = 'user_responder'
const OUTSIDER = 'user_outsider'

let store: FakeStore

async function run<T = Record<string, unknown>>(name: string, userId: string, params: Record<string, unknown>) {
  const handler = incidentActions[name] as ActionHandler<Env>
  // ctx.tools is the scaffold's caller-bound toolset; handlers must ignore it.
  const callerTools = store.toolsFor(userId)
  return (await handler({ userId, params, tools: callerTools as never, env: {} as Env, callerJwt: 'jwt' })) as ActionResult<T>
}

function expectCode(res: ActionResult<unknown>, code: string) {
  expect(res.success).toBe(false)
  if (!res.success) expect(res.code).toBe(code)
}

async function createIncident(userId = COMMANDER): Promise<string> {
  const res = await run<{ incidentId: string }>('create-incident', userId, {
    title: 'Checkout API returning 503s (fictional)',
    severity: 'SEV2',
    requestId: crypto.randomUUID(),
  })
  if (!res.success) throw new Error(res.error)
  return res.data.incidentId
}

async function invite(incidentId: string): Promise<string> {
  const res = await run<{ token: string }>('create-invite', COMMANDER, { incidentId })
  if (!res.success) throw new Error(res.error)
  return res.data.token
}

async function withResponder(): Promise<string> {
  const id = await createIncident()
  const res = await run('redeem-invite', RESPONDER, { token: await invite(id) })
  expect(res.success).toBe(true)
  return id
}

beforeEach(() => {
  store = new FakeStore(schemas)
})

describe('create-incident', () => {
  it('makes the caller commander, with server-derived identity', async () => {
    const id = await createIncident()
    const [incident] = store.rows(COLLECTIONS.incidents)
    expect(incident.data).toMatchObject({ incidentId: id, commanderId: COMMANDER, status: 'investigating' })
    expect(store.rows(COLLECTIONS.members).map((m) => m.data)).toEqual([
      { teamId: id, userId: COMMANDER, role: 'commander', status: 'active', displayName: 'Unnamed member' },
    ])
  })

  it('writes every record as the system identity, so no person is ever createdBy', async () => {
    const id = await withResponder()
    await run('add-finding', RESPONDER, { incidentId: id, body: 'mine', requestId: crypto.randomUUID() })
    await run('create-action-item', RESPONDER, { incidentId: id, title: 'mine', requestId: crypto.randomUUID() })
    for (const name of Object.values(COLLECTIONS)) {
      for (const row of store.rows(name)) expect(row.createdBy, `${name}`).toBe(SYSTEM_WRITER_ID)
    }
    const finding = store.rows(COLLECTIONS.timeline).find((e) => e.data.type === 'finding')
    expect(finding?.data.authorId).toBe(RESPONDER)
  })

  it('ignores client-supplied commander, role and author fields', async () => {
    const res = await run<{ incidentId: string }>('create-incident', COMMANDER, {
      title: 'Spoof attempt',
      severity: 'SEV3',
      requestId: crypto.randomUUID(),
      commanderId: OUTSIDER,
      role: 'responder',
    })
    expect(res.success).toBe(true)
    expect(store.rows(COLLECTIONS.incidents)[0].data.commanderId).toBe(COMMANDER)
  })

  it('is idempotent per requestId (retry creates nothing new)', async () => {
    const params = { title: 'Retry me', severity: 'SEV1', requestId: crypto.randomUUID() }
    const a = await run<{ incidentId: string; created: boolean }>('create-incident', COMMANDER, params)
    const b = await run<{ incidentId: string; created: boolean }>('create-incident', COMMANDER, params)
    expect(a.success && b.success && a.data.incidentId === b.data.incidentId).toBe(true)
    expect(b.success && b.data.created).toBe(false)
    expect(store.rows(COLLECTIONS.incidents)).toHaveLength(1)
    expect(store.rows(COLLECTIONS.members)).toHaveLength(1)
  })

  it('rejects invalid input', async () => {
    expectCode(await run('create-incident', COMMANDER, { title: '', severity: 'SEV2', requestId: crypto.randomUUID() }), 'invalid_input')
    expectCode(await run('create-incident', COMMANDER, { title: 'x', severity: 'SEV9', requestId: crypto.randomUUID() }), 'invalid_input')
    expectCode(await run('create-incident', COMMANDER, { title: 'x'.repeat(121), severity: 'SEV2', requestId: crypto.randomUUID() }), 'invalid_input')
  })
})

describe('outsider', () => {
  it('cannot mutate an incident even with its id (same answer as nonexistent)', async () => {
    const id = await createIncident()
    const attempts: [string, Record<string, unknown>][] = [
      ['add-finding', { incidentId: id, body: 'hi', requestId: crypto.randomUUID() }],
      ['create-invite', { incidentId: id }],
      ['update-status', { incidentId: id, status: 'mitigated' }],
      ['resolve-incident', { incidentId: id, resolutionNote: 'done' }],
      ['remove-member', { incidentId: id, userId: COMMANDER }],
      ['create-action-item', { incidentId: id, title: 'x', requestId: crypto.randomUUID() }],
    ]
    for (const [name, params] of attempts) expectCode(await run(name, OUTSIDER, params), 'not_found')
    expectCode(await run('add-finding', OUTSIDER, { incidentId: 'inc_doesnotexist', body: 'hi', requestId: crypto.randomUUID() }), 'not_found')
  })
})

describe('responder', () => {
  it('can post findings but not commander-only actions', async () => {
    const id = await withResponder()
    expect((await run('add-finding', RESPONDER, { incidentId: id, body: 'p99 spiked', requestId: crypto.randomUUID() })).success).toBe(true)
    expectCode(await run('create-invite', RESPONDER, { incidentId: id }), 'forbidden')
    expectCode(await run('update-status', RESPONDER, { incidentId: id, status: 'mitigated' }), 'forbidden')
    expectCode(await run('resolve-incident', RESPONDER, { incidentId: id, resolutionNote: 'x' }), 'forbidden')
    expectCode(await run('remove-member', RESPONDER, { incidentId: id, userId: COMMANDER }), 'forbidden')
  })

  it('may only assign action items to self and only update own items', async () => {
    const id = await withResponder()
    expectCode(await run('create-action-item', RESPONDER, { incidentId: id, title: 'x', assigneeId: COMMANDER, requestId: crypto.randomUUID() }), 'forbidden')
    const mine = await run<{ actionItemId: string }>('create-action-item', RESPONDER, { incidentId: id, title: 'Roll back', assigneeId: RESPONDER, requestId: crypto.randomUUID() })
    const theirs = await run<{ actionItemId: string }>('create-action-item', COMMANDER, { incidentId: id, title: 'Comms', assigneeId: COMMANDER, requestId: crypto.randomUUID() })
    if (!mine.success || !theirs.success) throw new Error('setup failed')
    expect((await run('update-action-item', RESPONDER, { actionItemId: mine.data.actionItemId, status: 'done' })).success).toBe(true)
    expectCode(await run('update-action-item', RESPONDER, { actionItemId: theirs.data.actionItemId, status: 'done' }), 'forbidden')
    expectCode(await run('update-action-item', RESPONDER, { actionItemId: mine.data.actionItemId, assigneeId: COMMANDER }), 'forbidden')
  })

  it('cannot be assigned work if not an active member', async () => {
    const id = await createIncident()
    expectCode(await run('create-action-item', COMMANDER, { incidentId: id, title: 'x', assigneeId: OUTSIDER, requestId: crypto.randomUUID() }), 'invalid_input')
  })
})

describe('invitations', () => {
  it('stores only a hash and grants responder access once', async () => {
    const id = await createIncident()
    const token = await invite(id)
    const [row] = store.rows(COLLECTIONS.invites)
    expect(JSON.stringify(row.data)).not.toContain(token)
    expect(row.data.role).toBe('responder')

    const res = await run<{ incidentId: string }>('redeem-invite', RESPONDER, { token })
    expect(res.success && res.data.incidentId).toBe(id)
    expect(store.rows(COLLECTIONS.members).find((m) => m.data.userId === RESPONDER)?.data).toMatchObject({ role: 'responder', status: 'active' })
    expectCode(await run('redeem-invite', OUTSIDER, { token }), 'invite_used')
  })

  it('rejects malformed and unknown tokens', async () => {
    await createIncident()
    expectCode(await run('redeem-invite', RESPONDER, { token: 'short' }), 'invalid_input')
    expectCode(await run('redeem-invite', RESPONDER, { token: 'A'.repeat(43) }), 'invite_invalid')
  })

  it('rejects expired tokens', async () => {
    const id = await createIncident()
    const token = await invite(id)
    const [row] = store.rows(COLLECTIONS.invites)
    ;(row.data as unknown as InviteData).expiresAt = new Date(Date.now() - 1000).toISOString()
    expectCode(await run('redeem-invite', RESPONDER, { token }), 'invite_expired')
  })

  it('concurrent redemption by different users grants exactly one membership', async () => {
    const id = await createIncident()
    const token = await invite(id)
    const users = ['u1', 'u2', 'u3', 'u4', 'u5']
    const results = await Promise.all(users.map((u) => run('redeem-invite', u, { token })))
    expect(results.filter((r) => r.success)).toHaveLength(1)
    for (const r of results.filter((x) => !x.success)) expectCode(r, 'invite_used')
    const joined = store.rows(COLLECTIONS.members).filter((m) => users.includes(m.data.userId as string))
    expect(joined).toHaveLength(1)
  })

  it('does not change the role of an existing member (no escalation or demotion)', async () => {
    const id = await createIncident()
    const res = await run<{ alreadyMember: boolean }>('redeem-invite', COMMANDER, { token: await invite(id) })
    expect(res.success && res.data.alreadyMember).toBe(true)
    expect(store.rows(COLLECTIONS.members).find((m) => m.data.userId === COMMANDER)?.data.role).toBe('commander')
    // ...and the invite stays unused for its intended recipient.
    expect(store.rows(COLLECTIONS.invites)[0].data.usedBy).toBeUndefined()
  })

  it('lets the claimant resume after a partial failure', async () => {
    const id = await createIncident()
    const token = await invite(id)
    expect((await run('redeem-invite', RESPONDER, { token })).success).toBe(true)
    // Simulate "claim written, membership write lost".
    const m = store.rows(COLLECTIONS.members).find((r) => r.data.userId === RESPONDER)!
    store.table(COLLECTIONS.members).delete(m.recordId)
    expect((await run('redeem-invite', RESPONDER, { token })).success).toBe(true)
    expect(store.rows(COLLECTIONS.members).some((r) => r.data.userId === RESPONDER && r.data.status === 'active')).toBe(true)
  })
})

describe('removal', () => {
  it('revokes all write access immediately', async () => {
    const id = await withResponder()
    expect((await run('remove-member', COMMANDER, { incidentId: id, userId: RESPONDER })).success).toBe(true)
    expectCode(await run('add-finding', RESPONDER, { incidentId: id, body: 'still here?', requestId: crypto.randomUUID() }), 'not_found')
    expectCode(await run('remove-member', COMMANDER, { incidentId: id, userId: COMMANDER }), 'forbidden')
  })
})

describe('removal cannot be undone by replaying an old invite', () => {
  it('a removed member reusing the token they already redeemed is refused', async () => {
    const id = await createIncident()
    const token = await invite(id)
    expect((await run('redeem-invite', RESPONDER, { token })).success).toBe(true)
    expect((await run('remove-member', COMMANDER, { incidentId: id, userId: RESPONDER })).success).toBe(true)
    expectCode(await run('redeem-invite', RESPONDER, { token }), 'invite_used')
    expect(store.rows(COLLECTIONS.members).find((m) => m.data.userId === RESPONDER)?.data.status).toBe('removed')
    // A NEW invite from the commander does re-admit them, as a responder.
    expect((await run('redeem-invite', RESPONDER, { token: await invite(id) })).success).toBe(true)
    expect(store.rows(COLLECTIONS.members).find((m) => m.data.userId === RESPONDER)?.data).toMatchObject({ status: 'active', role: 'responder' })
  })
})

describe('recovery after partial failure (simulated with injected write faults)', () => {
  it('create-incident: membership written, incident write fails → retry completes once', async () => {
    const params = { title: 'Partial', severity: 'SEV2', requestId: crypto.randomUUID() }
    store.failNext('create', COLLECTIONS.incidents)
    expectCode(await run('create-incident', COMMANDER, params), 'storage_error')
    expect(store.rows(COLLECTIONS.incidents)).toHaveLength(0)
    expect(store.rows(COLLECTIONS.members)).toHaveLength(1) // inert: no incident to read
    const retry = await run<{ incidentId: string; created: boolean }>('create-incident', COMMANDER, params)
    expect(retry.success && retry.data.created).toBe(true)
    expect(store.rows(COLLECTIONS.incidents)).toHaveLength(1)
    expect(store.rows(COLLECTIONS.members)).toHaveLength(1)
  })

  it('redeem: claim written, membership write fails → claimant retry succeeds; nobody else can use it', async () => {
    const id = await createIncident()
    const token = await invite(id)
    store.failNext('create', COLLECTIONS.members)
    expectCode(await run('redeem-invite', RESPONDER, { token }), 'storage_error')
    expect(store.rows(COLLECTIONS.members).some((m) => m.data.userId === RESPONDER)).toBe(false)
    expectCode(await run('redeem-invite', OUTSIDER, { token }), 'invite_used')
    expect((await run('redeem-invite', RESPONDER, { token })).success).toBe(true)
    expect(store.rows(COLLECTIONS.members).filter((m) => m.data.userId === RESPONDER)).toHaveLength(1)
    expect(store.rows(COLLECTIONS.timeline).filter((e) => e.data.type === 'member_joined')).toHaveLength(1)
  })

  it('redeem: membership written, mark-used fails → still single-use', async () => {
    const id = await createIncident()
    const token = await invite(id)
    store.failNext('update', COLLECTIONS.invites)
    expectCode(await run('redeem-invite', RESPONDER, { token }), 'storage_error')
    expectCode(await run('redeem-invite', OUTSIDER, { token }), 'invite_used')
    const again = await run<{ alreadyMember: boolean }>('redeem-invite', RESPONDER, { token })
    expect(again.success && again.data.alreadyMember).toBe(true)
  })

  it('resolve: claim written, incident update fails → visible inconsistency, repaired by retry with the original note', async () => {
    const id = await createIncident()
    store.failNext('update', COLLECTIONS.incidents)
    expectCode(await run('resolve-incident', COMMANDER, { incidentId: id, resolutionNote: 'Original note' }), 'storage_error')
    expect(store.rows(COLLECTIONS.incidents)[0].data.status).toBe('investigating') // window: event exists, status stale
    expect((await run('resolve-incident', COMMANDER, { incidentId: id, resolutionNote: 'Different note' })).success).toBe(true)
    const incident = store.rows(COLLECTIONS.incidents)[0].data
    expect(incident).toMatchObject({ status: 'resolved', resolutionNote: 'Original note' })
    expect(store.rows(COLLECTIONS.timeline).filter((e) => e.data.type === 'resolved')).toHaveLength(1)
  })
})

describe('resolution', () => {
  it('requires a note, freezes the room, and is idempotent under concurrency', async () => {
    const id = await withResponder()
    expectCode(await run('resolve-incident', COMMANDER, { incidentId: id, resolutionNote: '  ' }), 'invalid_input')

    const results = await Promise.all([
      run('resolve-incident', COMMANDER, { incidentId: id, resolutionNote: 'Rolled back deploy (first)' }),
      run('resolve-incident', COMMANDER, { incidentId: id, resolutionNote: 'Rolled back deploy (second)' }),
    ])
    expect(results.every((r) => r.success)).toBe(true)
    const resolvedEvents = store.rows(COLLECTIONS.timeline).filter((e) => e.data.type === 'resolved')
    expect(resolvedEvents).toHaveLength(1)
    const incident = store.rows(COLLECTIONS.incidents)[0].data
    expect(incident.status).toBe('resolved')
    expect(incident.resolutionNote).toBe(resolvedEvents[0].data.body)

    expect((await run('resolve-incident', COMMANDER, { incidentId: id, resolutionNote: 'again' })).success).toBe(true)
    expectCode(await run('add-finding', RESPONDER, { incidentId: id, body: 'late', requestId: crypto.randomUUID() }), 'frozen')
    expectCode(await run('create-invite', COMMANDER, { incidentId: id }), 'frozen')
    expectCode(await run('update-status', COMMANDER, { incidentId: id, status: 'investigating' }), 'frozen')
  })

  it('cannot reach resolved through update-status', async () => {
    const id = await createIncident()
    expectCode(await run('update-status', COMMANDER, { incidentId: id, status: 'resolved' }), 'invalid_transition')
  })
})

describe('findings', () => {
  it('double-submit with the same requestId records one finding; concurrent authors both persist', async () => {
    const id = await withResponder()
    const requestId = crypto.randomUUID()
    await Promise.all([
      run('add-finding', RESPONDER, { incidentId: id, body: 'dup', requestId }),
      run('add-finding', RESPONDER, { incidentId: id, body: 'dup', requestId }),
      run('add-finding', COMMANDER, { incidentId: id, body: 'other', requestId: crypto.randomUUID() }),
    ])
    const findings = store.rows(COLLECTIONS.timeline).filter((e) => e.data.type === 'finding')
    expect(findings.map((f) => f.data.body).sort()).toEqual(['dup', 'other'])
  })
})

describe('member display names (server-copied, never from params)', () => {
  const seedUser = (id: string, name: string) =>
    store.table('users').set(id, { recordId: id, data: { name }, createdBy: id, createdAt: '', updatedAt: '' })
  const memberRow = (incidentId: string, userId: string) =>
    store.rows(COLLECTIONS.members).find((r) => r.data.teamId === incidentId && r.data.userId === userId)

  it('copies the name from the users row for the commander and the joining responder', async () => {
    seedUser(COMMANDER, 'Alex Morgan')
    seedUser(RESPONDER, 'Jamie Chen')
    const id = await createIncident()
    const res = await run('redeem-invite', RESPONDER, { token: await invite(id), displayName: 'Forged Name' })
    expect(res.success).toBe(true)
    expect(memberRow(id, COMMANDER)?.data.displayName).toBe('Alex Morgan')
    expect(memberRow(id, RESPONDER)?.data.displayName).toBe('Jamie Chen')
  })

  it('falls back to a neutral label when the users row has no name', async () => {
    const id = await createIncident()
    expect(memberRow(id, COMMANDER)?.data.displayName).toBe('Unnamed member')
  })
})
