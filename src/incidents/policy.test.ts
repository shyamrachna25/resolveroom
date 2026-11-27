import { describe, expect, it } from 'vitest'
import { can, canAssign, canTransition, canUpdateActionItem, checkInvite, type Capability } from './policy'
import { generateInviteToken, hashInviteToken, deterministicId } from '../server/incidents/crypto'
import { redeemInviteInput } from './validation'

const commander = { role: 'commander' as const, status: 'active' as const, userId: 'c' }
const responder = { role: 'responder' as const, status: 'active' as const, userId: 'r' }
const removed = { role: 'responder' as const, status: 'removed' as const, userId: 'x' }

describe('capability matrix', () => {
  const commanderOnly: Capability[] = ['invite.create', 'member.remove', 'status.update', 'incident.resolve', 'action.assign_any', 'action.update_any']
  const shared: Capability[] = ['incident.read', 'finding.create', 'action.create']

  it('commander has everything', () => {
    for (const c of [...commanderOnly, ...shared]) expect(can(commander, c)).toBe(true)
  })
  it('responder has only shared capabilities', () => {
    for (const c of shared) expect(can(responder, c)).toBe(true)
    for (const c of commanderOnly) expect(can(responder, c)).toBe(false)
  })
  it('removed members and non-members have nothing', () => {
    for (const c of [...commanderOnly, ...shared]) {
      expect(can(removed, c)).toBe(false)
      expect(can(null, c)).toBe(false)
    }
  })
})

describe('status transitions', () => {
  it('allows only investigating <-> mitigated manually', () => {
    expect(canTransition('investigating', 'mitigated')).toBe(true)
    expect(canTransition('mitigated', 'investigating')).toBe(true)
    expect(canTransition('investigating', 'resolved')).toBe(false)
    expect(canTransition('resolved', 'investigating')).toBe(false)
  })
})

describe('action items', () => {
  it('assignment rules', () => {
    expect(canAssign(responder, undefined)).toBe(true)
    expect(canAssign(responder, 'r')).toBe(true)
    expect(canAssign(responder, 'c')).toBe(false)
    expect(canAssign(commander, 'r')).toBe(true)
    expect(canAssign(removed, 'x')).toBe(false)
  })
  it('update rules', () => {
    expect(canUpdateActionItem(responder, { assigneeId: 'r' }, { reassign: false })).toBe(true)
    expect(canUpdateActionItem(responder, { assigneeId: 'r' }, { reassign: true })).toBe(false)
    expect(canUpdateActionItem(responder, { assigneeId: 'c' }, { reassign: false })).toBe(false)
    expect(canUpdateActionItem(commander, { assigneeId: 'r' }, { reassign: true })).toBe(true)
    expect(canUpdateActionItem(removed, { assigneeId: 'x' }, { reassign: false })).toBe(false)
  })
})

describe('invite checks', () => {
  const now = new Date('2026-11-27T12:00:00Z')
  it('fresh, expired, used, resumable', () => {
    expect(checkInvite({ expiresAt: '2026-11-28T00:00:00Z' }, 'u', now)).toEqual({ ok: true, resumed: false })
    expect(checkInvite({ expiresAt: '2026-11-27T12:00:00Z' }, 'u', now)).toEqual({ ok: false, reason: 'invite_expired' })
    expect(checkInvite({ expiresAt: 'garbage' }, 'u', now)).toEqual({ ok: false, reason: 'invite_expired' })
    expect(checkInvite({ expiresAt: '2026-11-28T00:00:00Z', usedBy: 'other' }, 'u', now)).toEqual({ ok: false, reason: 'invite_used' })
    expect(checkInvite({ expiresAt: '2020-01-01T00:00:00Z', usedBy: 'u' }, 'u', now)).toEqual({ ok: true, resumed: true })
  })
})

describe('crypto helpers', () => {
  it('tokens are 43-char base64url, unique, and pass validation', () => {
    const tokens = new Set(Array.from({ length: 200 }, generateInviteToken))
    expect(tokens.size).toBe(200)
    for (const t of tokens) expect(redeemInviteInput.safeParse({ token: t }).success).toBe(true)
  })
  it('hash is deterministic hex and does not contain the token', async () => {
    const t = generateInviteToken()
    const h = await hashInviteToken(t)
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashInviteToken(t)).toBe(h)
    expect(h).not.toContain(t)
  })
  it('deterministic ids differ per caller for the same request id', async () => {
    expect(await deterministicId('inc', 'a', 'req')).toBe(await deterministicId('inc', 'a', 'req'))
    expect(await deterministicId('inc', 'a', 'req')).not.toBe(await deterministicId('inc', 'b', 'req'))
  })
})
