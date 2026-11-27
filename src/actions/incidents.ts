/**
 * ResolveRoom server actions — the ONLY write path for incident data.
 *
 * Every handler:
 *   1. validates `params` with zod (src/incidents/validation.ts),
 *   2. derives the caller from the verified JWT (`userId` — never params),
 *   3. loads the incident + caller membership and checks the capability
 *      (src/server/incidents/access.ts), because `tools.*` bypass RBAC,
 *   4. writes in an order that is safe to retry (no multi-record
 *      transactions exist in the SDK; see "Consistency" notes inline).
 *
 * Audit fields: `commanderId`, `authorId`, `userId` are set explicitly from the
 * verified caller id (never params). Timestamps are server-side.
 */

import type { ActionHandler, ActionResult } from 'deepspace/worker'
import type { Env } from '../../worker'
import {
  COLLECTIONS,
  INVITE_TTL_MS,
  LIMITS,
  type ActionItemData,
  type InviteData,
  type TimelineEventData,
  type TimelineType,
} from '../incidents/model'
import { canAssign, canTransition, canUpdateActionItem, checkInvite, isFrozen } from '../incidents/policy'
import {
  addFindingInput,
  createActionItemInput,
  createIncidentInput,
  incidentRefInput,
  redeemInviteInput,
  removeMemberInput,
  resolveIncidentInput,
  updateActionItemInput,
  updateStatusInput,
} from '../incidents/validation'
import {
  fail,
  findOne,
  getIncident,
  getMembership,
  guarded,
  isDuplicate,
  must,
  ok,
  parseInput,
  requireCapability,
} from '../server/incidents/access'
import { deterministicId, generateInviteToken, hashInviteToken } from '../server/incidents/crypto'
import type { RecordTools } from '../server/incidents/system-tools'

/**
 * Handlers receive record tools that write as the SYSTEM identity (see
 * system-tools.ts) — never the caller-bound `ctx.tools` — so `createdBy`
 * never grants a person read access. `userId` is the verified caller.
 */
interface IncidentContext {
  userId: string
  params: Record<string, unknown>
  tools: RecordTools
}
type Handler = (ctx: IncidentContext) => Promise<ActionResult>

interface NewEvent {
  incidentId: string
  /** Always the verified caller (server-derived). */
  authorId: string
  type: TimelineType
  body?: string
  dedupeKey?: string
}

function appendEvent(tools: RecordTools, event: NewEvent) {
  return tools.create(COLLECTIONS.timeline, { ...event, body: event.body ?? '' })
}

/** Best-effort audit write: a missing audit row must not undo a completed change. */
async function appendAudit(tools: RecordTools, event: NewEvent): Promise<boolean> {
  const res = await appendEvent(tools, event)
  if (res.success || isDuplicate(res)) return true
  console.warn(`[incidents] audit event ${event.type} not recorded: ${res.error}`)
  return false
}

/**
 * The caller's public display name, read server-side from their own users row
 * (never from params). Stored on the membership so co-members can see names
 * while the app-wide roster stays private.
 */
async function displayNameOf(tools: RecordTools, userId: string): Promise<string> {
  const res = await tools.get<{ name?: unknown } & Record<string, unknown>>('users', userId)
  const name = res.success && typeof res.data.record.data.name === 'string' ? res.data.record.data.name.trim() : ''
  return name.slice(0, LIMITS.displayNameMax) || 'Unnamed member'
}

async function requireActiveMember(tools: RecordTools, incidentId: string, userId: string): Promise<boolean> {
  const m = await getMembership(tools, incidentId, userId)
  return m?.data.status === 'active'
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

/**
 * Consistency: membership → incident → audit event.
 * The id is derived from (caller, requestId), so a retry after any partial
 * failure converges on the same incident. Writing the commander membership
 * first means an incident never exists without a commander; a crash after
 * step 1 leaves only an inert membership for an incident that doesn't exist.
 */
export const createIncident: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(createIncidentInput, params)
    const incidentId = await deterministicId('inc', userId, input.requestId)

    if (await getIncident(tools, incidentId)) return ok({ incidentId, created: false })

    const membership = await tools.create(COLLECTIONS.members, {
      teamId: incidentId,
      userId,
      role: 'commander',
      status: 'active',
      displayName: await displayNameOf(tools, userId),
    })
    if (!isDuplicate(membership)) must(membership, 'create commander membership')

    must(
      await tools.create(
        COLLECTIONS.incidents,
        {
          incidentId,
          title: input.title,
          description: input.description,
          severity: input.severity,
          status: 'investigating',
          commanderId: userId,
        },
        incidentId,
      ),
      'create incident',
    )

    await appendAudit(tools, { incidentId, authorId: userId, type: 'incident_created', dedupeKey: `created:${incidentId}` })
    return ok({ incidentId, created: true })
  })

/**
 * Consistency: status update, then audit event. If the event write fails the
 * status change stands and `auditRecorded: false` is returned (documented).
 */
export const updateStatus: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(updateStatusInput, params)
    const { incident } = await requireCapability(tools, input.incidentId, userId, 'status.update', { mutating: true })
    const from = incident.data.status
    if (from === input.status) return ok({ status: from, changed: false })
    if (!canTransition(from, input.status)) {
      return fail('invalid_transition', `Cannot change status from ${from} to ${input.status}.`)
    }
    must(await tools.update(COLLECTIONS.incidents, incident.recordId, { status: input.status }), 'update status')
    const auditRecorded = await appendAudit(tools, {
      incidentId: input.incidentId,
      authorId: userId,
      type: 'status_change',
      body: `${from} → ${input.status}`,
    })
    return ok({ status: input.status, changed: true, auditRecorded })
  })

/**
 * Idempotent resolution.
 * 1. Claim: insert the `resolved` event with dedupeKey `resolve:<id>`.
 *    `uniqueOn` makes this check-and-insert atomic inside the RecordRoom DO,
 *    so exactly one resolution event can ever exist.
 * 2. Apply: set status/note/resolvedAt FROM THE WINNING CLAIM, so a losing
 *    concurrent request can't overwrite the note.
 * A crash between 1 and 2 is repaired by retrying: step 1 reports duplicate,
 * step 2 re-applies. Until then the incident briefly shows the old status.
 */
export const resolveIncident: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(resolveIncidentInput, params)
    const { incident } = await requireCapability(tools, input.incidentId, userId, 'incident.resolve', {
      mutating: false,
    })
    if (isFrozen(incident.data)) return ok({ alreadyResolved: true })

    const dedupeKey = `resolve:${input.incidentId}`
    let note = input.resolutionNote
    let resolvedAt = new Date().toISOString()
    const claim = await appendEvent(tools, {
      incidentId: input.incidentId,
      authorId: userId,
      type: 'resolved',
      body: note,
      dedupeKey,
    })
    if (!claim.success) {
      if (!isDuplicate(claim)) must(claim, 'record resolution')
      const winner = await findOne<TimelineEventData & Record<string, unknown>>(tools, COLLECTIONS.timeline, {
        dedupeKey,
      })
      if (winner) {
        note = winner.data.body ?? note
        resolvedAt = winner.createdAt
      }
    }
    must(
      await tools.update(COLLECTIONS.incidents, incident.recordId, {
        status: 'resolved',
        resolutionNote: note,
        resolvedAt,
      }),
      'resolve incident',
    )
    return ok({ alreadyResolved: !claim.success })
  })

// ---------------------------------------------------------------------------
// Invitations and membership
// ---------------------------------------------------------------------------

/**
 * Commander-only. Returns the raw token exactly once, to the caller; only
 * its SHA-256 hash is stored, in a collection no client role can read.
 * The invited role is fixed server-side to `responder`.
 */
export const createInvite: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const { incidentId } = parseInput(incidentRefInput, params)
    await requireCapability(tools, incidentId, userId, 'invite.create', { mutating: true })

    const now = new Date()
    const existing = must(
      await tools.query<InviteData & Record<string, unknown>>(COLLECTIONS.invites, { where: { incidentId }, limit: 200 }),
      'read invitations',
    )
    const outstanding = existing.records.filter(
      (r) => !r.data.usedBy && Date.parse(r.data.expiresAt) > now.getTime(),
    ).length
    if (outstanding >= LIMITS.activeInvitesMax) {
      return fail('limit_reached', `At most ${LIMITS.activeInvitesMax} outstanding invitations per incident.`)
    }

    const token = generateInviteToken()
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString()
    must(
      await tools.create(COLLECTIONS.invites, {
        incidentId,
        tokenHash: await hashInviteToken(token),
        role: 'responder',
        expiresAt,
      }),
      'create invitation',
    )
    return ok({ token, expiresAt })
  })

const INVITE_MESSAGES = {
  invite_invalid: 'This invitation link is invalid.',
  invite_used: 'This invitation has already been used.',
  invite_expired: 'This invitation has expired. Ask the incident commander for a new link.',
} as const

/**
 * Signed-in caller redeems a token.
 * Order: validate → (already active member? return, without consuming) →
 * CLAIM via unique `invite:<inviteId>` timeline event → membership → mark
 * invite used. The claim is the atomic step: of N concurrent redeemers
 * exactly one insert succeeds; the rest see a duplicate whose author isn't
 * them and get `invite_used`. The winner can safely retry after a partial
 * failure because a claim authored by them resumes instead of failing.
 */
export const redeemInvite: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const { token } = parseInput(redeemInviteInput, params)
    const invite = await findOne<InviteData & Record<string, unknown>>(tools, COLLECTIONS.invites, {
      tokenHash: await hashInviteToken(token),
    })
    if (!invite) return fail('invite_invalid', INVITE_MESSAGES.invite_invalid)

    const incidentId = invite.data.incidentId
    const incident = await getIncident(tools, incidentId)
    if (!incident) return fail('invite_invalid', INVITE_MESSAGES.invite_invalid)

    const existing = await getMembership(tools, incidentId, userId)
    // Never changes an existing member's role (no escalation, no demotion).
    if (existing?.data.status === 'active') return ok({ incidentId, alreadyMember: true })
    if (isFrozen(incident.data)) return fail('frozen', 'This incident is resolved and no longer accepts responders.')

    const check = checkInvite(invite.data, userId, new Date())
    if (!check.ok) return fail(check.reason, INVITE_MESSAGES[check.reason])

    const dedupeKey = `invite:${invite.recordId}`
    const claim = await appendEvent(tools, { incidentId, authorId: userId, type: 'member_joined', dedupeKey })
    if (!claim.success) {
      if (!isDuplicate(claim)) must(claim, 'claim invitation')
      const winner = await findOne<TimelineEventData & Record<string, unknown>>(tools, COLLECTIONS.timeline, {
        dedupeKey,
      })
      if (!winner || winner.data.authorId !== userId) return fail('invite_used', INVITE_MESSAGES.invite_used)
    }
    const resumed = !claim.success

    if (existing) {
      // A removed member replaying the invite THEY already used must not
      // undo their removal. Only a fresh, unclaimed invite re-admits them.
      if (resumed) return fail('invite_used', INVITE_MESSAGES.invite_used)
      // Previously removed + new invite: re-admit with the invite's role.
      must(
        await tools.update(COLLECTIONS.members, existing.recordId, {
          status: 'active',
          role: invite.data.role,
          displayName: await displayNameOf(tools, userId),
        }),
        'restore membership',
      )
    } else {
      // userId is the verified caller — never taken from params.
      const created = await tools.create(COLLECTIONS.members, {
        teamId: incidentId,
        userId,
        role: invite.data.role,
        status: 'active',
        displayName: await displayNameOf(tools, userId),
      })
      if (!isDuplicate(created)) must(created, 'create membership')
    }

    must(
      await tools.update(COLLECTIONS.invites, invite.recordId, { usedBy: userId, usedAt: new Date().toISOString() }),
      'mark invitation used',
    )
    return ok({ incidentId, alreadyMember: false })
  })

/** Commander-only. Soft-removes (status → removed) so history stays intact. */
export const removeMember: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(removeMemberInput, params)
    await requireCapability(tools, input.incidentId, userId, 'member.remove', { mutating: true })
    if (input.userId === userId) return fail('forbidden', 'You cannot remove yourself.')

    const target = await getMembership(tools, input.incidentId, input.userId)
    if (!target || target.data.status !== 'active') return fail('not_found', 'That person is not an active member.')
    if (target.data.role === 'commander') return fail('forbidden', 'The commander cannot be removed.')

    must(await tools.update(COLLECTIONS.members, target.recordId, { status: 'removed' }), 'remove member')
    await appendAudit(tools, { incidentId: input.incidentId, authorId: userId, type: 'member_removed', body: input.userId })
    return ok({ removed: true })
  })

// ---------------------------------------------------------------------------
// Timeline and action items
// ---------------------------------------------------------------------------

/** Any active member. requestId → dedupeKey makes double-submits harmless. */
export const addFinding: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(addFindingInput, params)
    await requireCapability(tools, input.incidentId, userId, 'finding.create', { mutating: true })
    const res = await appendEvent(tools, {
      incidentId: input.incidentId,
      authorId: userId,
      type: 'finding',
      body: input.body,
      dedupeKey: await deterministicId('finding', userId, input.requestId),
    })
    if (isDuplicate(res)) return ok({ duplicate: true })
    must(res, 'add finding')
    return ok({ duplicate: false })
  })

export const createActionItem: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(createActionItemInput, params)
    const { membership } = await requireCapability(tools, input.incidentId, userId, 'action.create', {
      mutating: true,
    })
    if (!canAssign(membership.data, input.assigneeId)) {
      return fail('forbidden', 'Responders can only assign action items to themselves.')
    }
    if (input.assigneeId && !(await requireActiveMember(tools, input.incidentId, input.assigneeId))) {
      return fail('invalid_input', 'The assignee must be an active member of this incident.')
    }

    const actionItemId = await deterministicId('act', userId, input.requestId)
    const existing = await tools.get(COLLECTIONS.actionItems, actionItemId)
    if (existing.success) return ok({ actionItemId, created: false })

    must(
      await tools.create(
        COLLECTIONS.actionItems,
        { incidentId: input.incidentId, title: input.title, assigneeId: input.assigneeId ?? '', status: 'open' },
        actionItemId,
      ),
      'create action item',
    )
    await appendAudit(tools, { incidentId: input.incidentId, authorId: userId, type: 'action_created', body: input.title })
    return ok({ actionItemId, created: true })
  })

/**
 * Commander: any change. Responder: status only, on items assigned to them.
 * Setting the status it already has is a no-op success, so two people
 * completing the same item converge on one `done` state.
 */
export const updateActionItem: Handler = ({ userId, params, tools }) =>
  guarded(async () => {
    const input = parseInput(updateActionItemInput, params)
    const found = await tools.get<ActionItemData & Record<string, unknown>>(COLLECTIONS.actionItems, input.actionItemId)
    if (!found.success) return fail('not_found', 'Action item not found or you do not have access.')
    const item = found.data.record.data

    const { membership } = await requireCapability(tools, item.incidentId, userId, 'incident.read', {
      mutating: true,
    })
    const nextAssignee = input.assigneeId === undefined ? undefined : (input.assigneeId ?? '')
    const reassign = nextAssignee !== undefined && nextAssignee !== (item.assigneeId ?? '')
    if (!canUpdateActionItem(membership.data, item, { reassign })) {
      return fail('forbidden', 'You can only update action items assigned to you.')
    }
    if (reassign && nextAssignee && !(await requireActiveMember(tools, item.incidentId, nextAssignee))) {
      return fail('invalid_input', 'The assignee must be an active member of this incident.')
    }

    const patch: Partial<ActionItemData> = {}
    if (reassign) patch.assigneeId = nextAssignee
    if (input.status && input.status !== item.status) {
      patch.status = input.status
      patch.completedAt = input.status === 'done' ? new Date().toISOString() : ''
      patch.completedBy = input.status === 'done' ? userId : ''
    }
    if (Object.keys(patch).length === 0) return ok({ changed: false })

    must(await tools.update(COLLECTIONS.actionItems, input.actionItemId, patch), 'update action item')
    await appendAudit(tools, {
      incidentId: item.incidentId,
      authorId: userId,
      type: 'action_updated',
      body: `${item.title}${patch.status ? ` → ${patch.status}` : ''}`,
    })
    return ok({ changed: true })
  })

const handlers: Record<string, Handler> = {
  'create-incident': createIncident,
  'update-status': updateStatus,
  'resolve-incident': resolveIncident,
  'create-invite': createInvite,
  'redeem-invite': redeemInvite,
  'remove-member': removeMember,
  'add-finding': addFinding,
  'create-action-item': createActionItem,
  'update-action-item': updateActionItem,
}

/**
 * Adapt to the scaffold's ActionHandler contract. `toolsFor` supplies the
 * system-writer record tools (production) or an in-memory model (tests);
 * the caller-bound `ctx.tools` is deliberately not used for records.
 */
export function buildIncidentActions(toolsFor: (env: Env) => RecordTools): Record<string, ActionHandler<Env>> {
  return Object.fromEntries(
    Object.entries(handlers).map(([name, handler]) => [
      name,
      ((ctx) => handler({ userId: ctx.userId, params: ctx.params, tools: toolsFor(ctx.env) })) satisfies ActionHandler<Env>,
    ]),
  )
}

