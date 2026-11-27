/**
 * In-memory ActionTools for unit-testing action handlers.
 *
 * Mirrors the RecordRoom write semantics read from the installed SDK source
 * (node_modules/deepspace/dist/worker.js `putRecord`, ~L1520-1700):
 *  - create with an existing recordId is an upsert (merge),
 *  - `userBound` columns are stamped with the acting user on create and
 *    preserved on update,
 *  - `immutable` columns reject changes on update,
 *  - `required` columns are checked on create,
 *  - `uniqueOn` is a check-and-insert that ignores NULL/undefined values.
 * Each call is atomic, but calls yield to the event loop between each other,
 * so concurrent handlers interleave the way independent requests do.
 *
 * It is a model, not the SDK: behaviour verified here must still be
 * confirmed end-to-end (tests/incidents.spec.ts).
 */

import type { ActionResult, ActionTools } from 'deepspace/worker'
import type { CollectionSchema } from 'deepspace/schema'

interface Row {
  recordId: string
  data: Record<string, unknown>
  createdBy: string
  createdAt: string
  updatedAt: string
}

let seq = 0
const nextId = () => `rec_${(++seq).toString(36)}`
const tick = () => new Promise<void>((r) => setTimeout(r, 0))

type Op = 'create' | 'update'

export class FakeStore {
  readonly tables = new Map<string, Map<string, Row>>()
  /** Fault injection: the next matching write fails as a storage error. */
  private faults: { op: Op; collection: string; remaining: number }[] = []
  constructor(private readonly schemas: CollectionSchema[]) {}

  failNext(op: Op, collection: string, times = 1): void {
    this.faults.push({ op, collection, remaining: times })
  }

  private injected(op: Op, collection: string): ActionResult<{ recordId: string }> | null {
    const f = this.faults.find((x) => x.op === op && x.collection === collection && x.remaining > 0)
    if (!f) return null
    f.remaining -= 1
    return { success: false, error: `injected ${op} failure on ${collection}` }
  }

  table(name: string): Map<string, Row> {
    let t = this.tables.get(name)
    if (!t) this.tables.set(name, (t = new Map()))
    return t
  }

  rows(name: string): Row[] {
    return [...this.table(name).values()]
  }

  private schema(name: string): CollectionSchema {
    const s = this.schemas.find((x) => x.name === name)
    if (!s) throw new Error(`Schema not registered for collection: ${name}`)
    return s
  }

  put(collection: string, recordId: string, data: Record<string, unknown>, userId: string, updateOnly: boolean): ActionResult<{ recordId: string }> {
    const schema = this.schema(collection)
    const table = this.table(collection)
    const existing = table.get(recordId)
    if (updateOnly && !existing) return { success: false, error: `records.update: no record "${recordId}"` }
    const merged: Record<string, unknown> = existing ? { ...existing.data, ...data } : { ...data }
    for (const col of schema.columns) {
      if (!existing) {
        if (col.default !== undefined && merged[col.name] === undefined) merged[col.name] = col.default
        if (col.userBound) merged[col.name] = userId
        if (col.required && (merged[col.name] === undefined || merged[col.name] === null || merged[col.name] === '')) {
          return { success: false, error: `Required field '${col.name}' is missing` }
        }
      } else {
        if (col.immutable && data[col.name] !== undefined && data[col.name] !== existing.data[col.name]) {
          return { success: false, error: `Cannot modify immutable field '${col.name}'` }
        }
        if (col.userBound && data[col.name] !== undefined) merged[col.name] = existing.data[col.name]
      }
    }
    if (schema.uniqueOn?.length) {
      const values = schema.uniqueOn.map((f) => merged[f] ?? null)
      if (!values.includes(null)) {
        const clash = [...table.values()].some(
          (r) => r.recordId !== recordId && schema.uniqueOn!.every((f, i) => r.data[f] === values[i]),
        )
        if (clash) return { success: false, error: `Duplicate: a record with ${schema.uniqueOn.join(', ')} already exists in ${collection}` }
      }
    }
    const now = new Date().toISOString()
    table.set(recordId, {
      recordId,
      data: merged,
      createdBy: existing?.createdBy ?? userId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
    return { success: true, data: { recordId } }
  }

  toolsFor(userId: string): ActionTools {
    const store = this
    return {
      async create(collection, data, recordId) {
        await tick()
        const fault = store.injected('create', collection)
        if (fault) return fault
        return store.put(collection, recordId ?? nextId(), data, userId, false)
      },
      async update(collection, recordId, data) {
        await tick()
        const fault = store.injected('update', collection)
        if (fault) return fault
        return store.put(collection, recordId, data as Record<string, unknown>, userId, true)
      },
      async remove(collection, recordId) {
        await tick()
        store.table(collection).delete(recordId)
        return { success: true, data: { recordId } }
      },
      async deleteWhere() {
        throw new Error('not implemented in fake')
      },
      async get<T extends Record<string, unknown>>(collection: string, recordId: string) {
        await tick()
        const row = store.table(collection).get(recordId)
        if (!row) return { success: false as const, error: 'Record not found' }
        return { success: true as const, data: { record: { ...row, data: row.data as T } } }
      },
      async query<T extends Record<string, unknown>>(
        collection: string,
        options?: { where?: Record<string, unknown>; limit?: number },
      ) {
        await tick()
        const where = options?.where ?? {}
        const records = store
          .rows(collection)
          .filter((r) => Object.entries(where).every(([k, v]) => r.data[k] === v))
          .slice(0, options?.limit ?? Infinity)
          .map((r) => ({ ...r, data: r.data as T }))
        return { success: true as const, data: { records } } as ActionResult<{ records: (Row & { data: T })[] }>
      },
      async integration() {
        throw new Error('integrations are not available in unit tests')
      },
      async registerUser() {
        throw new Error('not implemented in fake')
      },
    } as ActionTools
  }
}
