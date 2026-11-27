/**
 * Browser → server action calls. The same envelope the SDK's own features use
 * (see deepspace/features/documents/src/documents-invitee-lookup.ts): POST
 * with the session's bearer token; the worker derives identity from it.
 */

import { getAuthToken } from 'deepspace'

export type ActionOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string }

export async function callAction<T>(name: string, params: Record<string, unknown>): Promise<ActionOutcome<T>> {
  let res: Response
  try {
    const token = await getAuthToken()
    if (!token) return { ok: false, code: 'unauthenticated', error: 'Please sign in again.' }
    res = await fetch(`/api/actions/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(params),
    })
  } catch {
    return { ok: false, code: 'network', error: 'Network error — check your connection and retry.' }
  }

  const body = (await res.json().catch(() => null)) as
    | { success: true; data: T }
    | { success: false; error?: string; code?: string }
    | { error?: string }
    | null

  if (body && 'success' in body && body.success) return { ok: true, data: body.data }
  if (res.status === 401) return { ok: false, code: 'unauthenticated', error: 'Please sign in again.' }
  const error = (body && 'error' in body && body.error) || `Request failed (${res.status})`
  const code = body && 'code' in body ? body.code : undefined
  return { ok: false, error, code }
}

/** Invite links carry the token in the URL fragment, which browsers never send to servers. */
export function inviteLink(token: string): string {
  return `${window.location.origin}/invite#${token}`
}

const PENDING_INVITE_KEY = 'resolveroom.pendingInvite'

/** Survives the OAuth round-trip (which lands on /home) within this tab only. */
export const pendingInvite = {
  get(): string | null {
    try {
      return sessionStorage.getItem(PENDING_INVITE_KEY)
    } catch {
      return null
    }
  },
  set(token: string): void {
    try {
      sessionStorage.setItem(PENDING_INVITE_KEY, token)
    } catch {
      /* storage unavailable: the link still works while the page stays open */
    }
  },
  clear(): void {
    try {
      sessionStorage.removeItem(PENDING_INVITE_KEY)
    } catch {
      /* ignore */
    }
  },
}
