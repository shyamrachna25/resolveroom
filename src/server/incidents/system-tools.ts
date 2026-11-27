/**
 * Record tools that act as a dedicated SYSTEM WRITER instead of the caller.
 *
 * Why (verified at runtime, Phase 1.1): the SDK's 'team' read rule always
 * admits a row's creator (`_created_by = caller` in the SQL filter,
 * worker.js ~L2253; `isOwner` in canRead). With the scaffold's caller-bound
 * `ctx.tools`, every finding/action item a responder created stayed readable
 * to them after removal — including later edits by others. Writing as a
 * sentinel identity that no authenticated user can hold means `createdBy`
 * never grants a human access; only an ACTIVE team_members row does.
 *
 * Consequence: `userBound` cannot be used for audit columns (it would stamp
 * the sentinel). Actions set `commanderId` / `authorId` / `userId` explicitly
 * from the verified caller id; clients still cannot write any collection.
 *
 * Same wire contract as `createActionTools` in src/server/action-routes.ts
 * (and the scaffold's own `getDocumentForAccess`): POST /api/tools/execute on
 * the app RecordRoom with `X-App-Action: true` (RBAC off).
 */

import type { ActionResult, ActionTools } from 'deepspace/worker'
import type { Env } from '../../../worker'

/** Not a valid auth user id (those are opaque alphanumerics); never a JWT subject. */
export const SYSTEM_WRITER_ID = 'system:resolveroom'

export type RecordTools = Pick<ActionTools, 'create' | 'update' | 'get' | 'query'>

export function createSystemRecordTools(env: Env): RecordTools {
  const stub = env.RECORD_ROOMS.get(env.RECORD_ROOMS.idFromName(`app:${env.DEEPSPACE_APP_ID}`))

  async function exec<T>(tool: string, params: Record<string, unknown>): Promise<ActionResult<T>> {
    const res = await stub.fetch(
      new Request('https://internal/api/tools/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': SYSTEM_WRITER_ID,
          'X-App-Action': 'true',
        },
        body: JSON.stringify({ tool, params }),
      }),
    )
    return (await res.json()) as ActionResult<T>
  }

  return {
    create: (collection, data, recordId) => exec('records.create', { collection, data, recordId }),
    update: (collection, recordId, data) => exec('records.update', { collection, recordId, data }),
    get: (collection, recordId) => exec('records.get', { collection, recordId }),
    query: (collection, options) => exec('records.query', { collection, ...options }),
  }
}
