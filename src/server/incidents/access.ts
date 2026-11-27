/**
 * Centralized membership/role checks for server actions.
 *
 * Why this exists: record tools in actions run with per-record RBAC OFF (see
 * src/server/action-routes.ts). Every action must therefore load the incident
 * and the caller's membership itself and decide — this module is the one
 * place that does it.
 *
 * Non-members get the same `not_found` answer whether or not the incident
 * exists, so an incident id is not an existence oracle.
 */

import type { ActionResult } from 'deepspace/worker'
import type { z } from 'zod'
import { COLLECTIONS, type IncidentData, type MembershipData } from '../../incidents/model'
import { can, isFrozen, type Capability } from '../../incidents/policy'
import type { RecordTools } from './system-tools'

export type Failure = Extract<ActionResult, { success: false }>

export type ErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'forbidden'
  | 'frozen'
  | 'invalid_transition'
  | 'invite_invalid'
  | 'invite_expired'
  | 'invite_used'
  | 'limit_reached'
  | 'storage_error'

export function fail(code: ErrorCode, error: string): Failure {
  return { success: false, code, error }
}

export function ok<T>(data: T): ActionResult<T> {
  return { success: true, data }
}

/** Raised inside an action to short-circuit with a typed failure. */
export class ActionFailure extends Error {
  constructor(readonly failure: Failure) {
    super(failure.error)
  }
}

export function parseInput<S extends z.ZodType>(schema: S, params: unknown): z.output<S> {
  const parsed = schema.safeParse(params)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const where = first?.path.length ? `${first.path.join('.')}: ` : ''
    throw new ActionFailure(fail('invalid_input', `${where}${first?.message ?? 'Invalid input'}`))
  }
  return parsed.data
}

/** Unwrap a tools.* result or throw a storage failure. */
export function must<T>(result: ActionResult<T>, what: string): T {
  if (!result.success) {
    // Log the SDK's message server-side; don't echo internals to the caller.
    console.warn(`[incidents] ${what} failed: ${result.error}`)
    throw new ActionFailure(fail('storage_error', `Could not ${what}. Please retry.`))
  }
  return result.data
}

export function isDuplicate(result: ActionResult<unknown>): boolean {
  return !result.success && result.error.startsWith('Duplicate:')
}

export interface Stored<T> {
  recordId: string
  data: T
  createdBy: string
  createdAt: string
}

export async function findOne<T extends Record<string, unknown>>(
  tools: RecordTools,
  collection: string,
  where: Record<string, unknown>,
): Promise<Stored<T> | null> {
  const res = await tools.query<T>(collection, { where, limit: 1 })
  const data = must(res, `read ${collection}`)
  const rec = data.records[0]
  return rec ? { recordId: rec.recordId, data: rec.data, createdBy: rec.createdBy, createdAt: rec.createdAt } : null
}

export async function getIncident(tools: RecordTools, incidentId: string): Promise<Stored<IncidentData> | null> {
  return findOne<IncidentData & Record<string, unknown>>(tools, COLLECTIONS.incidents, { incidentId })
}

export async function getMembership(
  tools: RecordTools,
  incidentId: string,
  userId: string,
): Promise<Stored<MembershipData> | null> {
  return findOne<MembershipData & Record<string, unknown>>(tools, COLLECTIONS.members, { teamId: incidentId, userId })
}

export interface IncidentAccess {
  incident: Stored<IncidentData>
  membership: Stored<MembershipData>
}

/**
 * Load the incident and the caller's ACTIVE membership, then require a
 * capability. `mutating` additionally rejects writes to a resolved incident.
 */
export async function requireCapability(
  tools: RecordTools,
  incidentId: string,
  userId: string,
  capability: Capability,
  options: { mutating: boolean },
): Promise<IncidentAccess> {
  const [incident, membership] = await Promise.all([
    getIncident(tools, incidentId),
    getMembership(tools, incidentId, userId),
  ])
  if (!incident || !membership || membership.data.status !== 'active') {
    throw new ActionFailure(fail('not_found', 'Incident not found or you do not have access.'))
  }
  if (!can(membership.data, capability)) {
    throw new ActionFailure(fail('forbidden', 'Your role in this incident does not allow that.'))
  }
  if (options.mutating && isFrozen(incident.data)) {
    throw new ActionFailure(fail('frozen', 'This incident is resolved and read-only.'))
  }
  return { incident, membership }
}

/** Run an action body, converting ActionFailure into its result. */
export async function guarded<T>(body: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await body()
  } catch (err) {
    if (err instanceof ActionFailure) return err.failure
    throw err
  }
}
