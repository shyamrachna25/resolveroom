/**
 * Token and id helpers. Web Crypto only — available in Workers and Node 22.
 */

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** 256 bits from the CSPRNG, base64url (43 chars). Shown once, never stored. */
export function generateInviteToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return toBase64Url(bytes)
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

/** What the database stores for an invite token. */
export function hashInviteToken(token: string): Promise<string> {
  return sha256Hex(`invite:v1:${token}`)
}

/**
 * Deterministic id from the caller and a client request id, so retrying the
 * same submission addresses the same record instead of creating a duplicate.
 * Including the caller's id means one user cannot target another's record by
 * reusing their request id.
 */
export async function deterministicId(prefix: string, ...parts: string[]): Promise<string> {
  return `${prefix}_${(await sha256Hex(parts.join('\u0000'))).slice(0, 24)}`
}
