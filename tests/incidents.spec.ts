/**
 * Phase 1 multi-user acceptance tests: three independently signed-in
 * accounts (commander, responder, outsider) via the native `users` fixture.
 *
 * Uses the three provisioned pool accounts BY NAME, because each test depends
 * on which identity acts (commander / responder / outsider). Create them once
 * with `npx deepspace test accounts create ... --password-stdin`.
 * Run (5173 is usually taken by `deepspace dev`):
 *   npx deepspace test run tests/incidents.spec.ts --port 5180
 *
 * Direct-request attacks reuse the browser session's own JWT (taken from the
 * records WebSocket URL), exactly what a malicious signed-in user could do.
 */
import { randomUUID } from 'node:crypto'
import type { Page, WebSocket } from '@playwright/test'
import { test, expect, loadAllTestAccounts } from 'deepspace/testing'

/** [commander, responder, outsider] — names from the local account registry. */
const ACCOUNTS = ['Alex Morgan', 'Jamie Chen', 'Taylor Brooks']
const available = new Set(loadAllTestAccounts().map((a) => a.name))
const missing = ACCOUNTS.filter((n) => !available.has(n))
test.skip(missing.length > 0, `Missing test accounts: ${missing.join(', ')}. See the header of tests/incidents.spec.ts.`)
test.describe.configure({ mode: 'serial' })
test.setTimeout(90_000)

type Result<T = Record<string, unknown>> = { success: true; data: T } | { success: false; error: string; code?: string }

/** Load /home and capture this session's JWT from the records socket. */
async function session(page: Page): Promise<{ token: string; frames: string[] }> {
  const frames: string[] = []
  const wsPromise = page.waitForEvent('websocket', (ws) => /\/ws\/[^/]+\?/.test(ws.url()) && ws.url().includes('token='))
  await page.goto('/home')
  const ws: WebSocket = await wsPromise
  ws.on('framereceived', (f) => frames.push(typeof f.payload === 'string' ? f.payload : f.payload.toString()))
  const token = new URL(ws.url()).searchParams.get('token')
  if (!token) throw new Error('no token on records socket')
  return { token, frames }
}

async function call<T = Record<string, unknown>>(page: Page, token: string, name: string, params: Record<string, unknown>) {
  const res = await page.request.post(`/api/actions/${name}`, {
    headers: { Authorization: `Bearer ${token}` },
    data: params,
  })
  return (await res.json()) as Result<T>
}

async function apiCreateIncident(page: Page, token: string, title: string): Promise<string> {
  const res = await call<{ incidentId: string }>(page, token, 'create-incident', {
    title,
    severity: 'SEV2',
    description: 'Fictional incident created by automated tests.',
    requestId: randomUUID(),
  })
  if (!res.success) throw new Error(res.error)
  return res.data.incidentId
}

async function apiInvite(page: Page, token: string, incidentId: string): Promise<string> {
  const res = await call<{ token: string }>(page, token, 'create-invite', { incidentId })
  if (!res.success) throw new Error(res.error)
  return res.data.token
}

test('T01: commander creates an incident in the UI; it persists after refresh', async ({ users }) => {
  const [commander] = await users(ACCOUNTS)
  const title = `Fictional checkout outage ${Date.now()}`
  await commander.page.goto('/home')
  await commander.page.getByRole('button', { name: 'New incident' }).first().click()
  await commander.page.getByLabel('Title').fill(title)
  await commander.page.getByLabel('Severity').selectOption('SEV1')
  await commander.page.getByRole('button', { name: 'Create incident' }).click()

  await expect(commander.page).toHaveURL(/\/incidents\/inc_/)
  await expect(commander.page.getByTestId('incident-title')).toHaveText(title, { timeout: 15_000 })
  await expect(commander.page.getByTestId('my-role')).toHaveText('You are the commander')

  await commander.page.reload()
  await expect(commander.page.getByTestId('incident-title')).toHaveText(title, { timeout: 15_000 })
  await commander.page.goto('/home')
  await expect(commander.page.getByTestId('incident-list')).toContainText(title)
})

test('T07: outsider cannot read, subscribe to, or mutate a known incident', async ({ users }) => {
  const [commander, , outsider] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const title = `Secret fictional incident ${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, title)

  const o = await session(outsider.page)
  await outsider.page.goto(`/incidents/${incidentId}`)
  await expect(outsider.page.getByTestId('incident-no-access')).toBeVisible({ timeout: 15_000 })
  // Commander changes something while the outsider is subscribed.
  await call(commander.page, c.token, 'add-finding', { incidentId, body: `finding for ${title}`, requestId: randomUUID() })
  await outsider.page.waitForTimeout(2_000)
  expect(o.frames.join('\n')).not.toContain(title)
  expect(o.frames.join('\n')).not.toContain(incidentId)

  for (const [name, params] of [
    ['add-finding', { incidentId, body: 'x', requestId: randomUUID() }],
    ['create-invite', { incidentId }],
    ['resolve-incident', { incidentId, resolutionNote: 'x' }],
    ['update-status', { incidentId, status: 'mitigated' }],
  ] as const) {
    const res = await call(outsider.page, o.token, name, params)
    expect(res.success, name).toBe(false)
    if (!res.success) expect(res.code, name).toBe('not_found')
  }
})

test('T02/T03: invite link grants responder access; changes appear live for both', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const title = `Fictional DNS incident ${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, title)

  await commander.page.goto(`/incidents/${incidentId}`)
  await commander.page.getByRole('button', { name: 'Generate invite link' }).click()
  const link = await commander.page.getByTestId('invite-link').inputValue()
  expect(link).toMatch(/\/invite#[A-Za-z0-9_-]{43}$/)

  await responder.page.goto(link)
  await expect(responder.page).toHaveURL(/\/invite$/) // token scrubbed from the address bar
  await responder.page.getByRole('button', { name: 'Join incident' }).click()
  await expect(responder.page.getByTestId('my-role')).toHaveText('You are the responder', { timeout: 15_000 })

  await expect(commander.page.getByTestId('member-list').locator('li')).toHaveCount(2, { timeout: 15_000 })

  const finding = `Resolver latency spike at 10:42 (fictional) ${Date.now()}`
  await responder.page.getByPlaceholder('What did you find?').fill(finding)
  await responder.page.getByRole('button', { name: 'Post finding' }).click()
  await expect(commander.page.getByTestId('timeline')).toContainText(finding, { timeout: 15_000 })
})

test('T06: responder cannot run commander-only actions by direct request', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional cache incident ${Date.now()}`)
  const r = await session(responder.page)
  expect((await call(responder.page, r.token, 'redeem-invite', { token: await apiInvite(commander.page, c.token, incidentId) })).success).toBe(true)

  for (const [name, params] of [
    ['create-invite', { incidentId }],
    ['resolve-incident', { incidentId, resolutionNote: 'x' }],
    ['update-status', { incidentId, status: 'mitigated' }],
  ] as const) {
    const res = await call(responder.page, r.token, name, params)
    expect(res.success, name).toBe(false)
    if (!res.success) expect(res.code, name).toBe('forbidden')
  }
})

test('invalid, reused and concurrently redeemed invitations', async ({ users }) => {
  const [commander, responder, outsider] = await users(ACCOUNTS)
  const c = await session(commander.page)

  await outsider.page.goto(`/invite#${'A'.repeat(43)}`)
  await outsider.page.getByRole('button', { name: 'Join incident' }).click()
  await expect(outsider.page.getByTestId('invite-error')).toHaveText('This invitation link is invalid.')

  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional queue incident ${Date.now()}`)
  const token = await apiInvite(commander.page, c.token, incidentId)
  const r = await session(responder.page)
  const o = await session(outsider.page)
  const results = await Promise.all([
    call(responder.page, r.token, 'redeem-invite', { token }),
    call(outsider.page, o.token, 'redeem-invite', { token }),
  ])
  expect(results.filter((x) => x.success)).toHaveLength(1)
  const loser = results.find((x) => !x.success)
  expect(loser && !loser.success && loser.code).toBe('invite_used')
})

test('removal: removed member loses the room live; cached data is hidden', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const title = `Fictional removal incident ${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, title)
  const r = await session(responder.page)
  await call(responder.page, r.token, 'redeem-invite', { token: await apiInvite(commander.page, c.token, incidentId) })

  await responder.page.goto(`/incidents/${incidentId}`)
  await expect(responder.page.getByTestId('incident-title')).toHaveText(title, { timeout: 15_000 })
  expect((await call(commander.page, c.token, 'remove-member', { incidentId, userId: await userIdOf(responder.page, incidentId, r.token) })).success).toBe(true)
  await expect(responder.page.getByText('You were removed from this incident')).toBeVisible({ timeout: 15_000 })
  await responder.page.goto('/home')
  await expect(responder.page.getByText(title)).toHaveCount(0)
})

/**
 * A session's user id, decoded (unverified, test-only) from its JWT.
 * ASSUMPTION: the id is in `sub` (or `userId`); not yet confirmed at runtime.
 */
async function userIdOf(_page: Page, incidentId: string, token: string): Promise<string> {
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { sub?: string; userId?: string }
  const id = payload.sub ?? payload.userId
  if (!id) throw new Error(`could not read user id for ${incidentId}`)
  return id
}

test('dashboard shows a newly joined incident without reload (workaround for missing SDK resubscribe)', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const title = `Fictional resubscribe probe ${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, title)
  const r = await session(responder.page) // responder's dashboard stays open
  await expect(responder.page.getByRole('heading', { name: 'Incidents' })).toBeVisible({ timeout: 15_000 })
  const before = r.frames.length

  // Redeem from a separate request, so the open dashboard socket is a bystander.
  const res = await call(responder.page, r.token, 'redeem-invite', { token: await apiInvite(commander.page, c.token, incidentId) })
  expect(res.success).toBe(true)
  // Workaround under test: the own-membership row arrives live and mounts a
  // per-incident subscription, so the open dashboard updates by itself.
  await expect(responder.page.getByTestId('incident-list')).toContainText(title, { timeout: 15_000 })

  // The SDK bug itself is still recorded (expected: no resubscribe frame).
  const gotResubscribe = r.frames.slice(before).some((f) => f.includes('records.resubscribe'))
  test.info().annotations.push({ type: 'sdk-observation', description: `resubscribe frame received: ${gotResubscribe}` })
  console.log(`[sdk-observation] resubscribe=${gotResubscribe}`)
})

test('SECURITY: a removed member has no continued server-side access to incident records', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const marker = `rm-${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional revocation incident ${marker}`)
  const r = await session(responder.page)
  expect((await call(responder.page, r.token, 'redeem-invite', { token: await apiInvite(commander.page, c.token, incidentId) })).success).toBe(true)
  const responderId = await userIdOf(responder.page, incidentId, r.token)
  const commanderId = await userIdOf(commander.page, incidentId, c.token)

  // Records the RESPONDER creates while a member.
  expect((await call(responder.page, r.token, 'add-finding', { incidentId, body: `finding ${marker}`, requestId: randomUUID() })).success).toBe(true)
  const item = await call<{ actionItemId: string }>(responder.page, r.token, 'create-action-item', {
    incidentId, title: `action ${marker}`, assigneeId: responderId, requestId: randomUUID(),
  })
  expect(item.success).toBe(true)
  if (!item.success) return

  // Responder keeps the room open (live subscriptions to timeline + action items).
  const roomFrames: string[] = []
  const onRoomSocket = (ws: WebSocket) => ws.on('framereceived', (f) => roomFrames.push(String(f.payload)))
  responder.page.on('websocket', onRoomSocket)
  await responder.page.goto(`/incidents/${incidentId}`)
  await expect(responder.page.getByTestId('incident-title')).toBeVisible({ timeout: 15_000 })
  // Sanity: the live socket really is carrying this room's data before removal.
  await expect.poll(() => roomFrames.join('\n').includes(`action ${marker}`), { timeout: 10_000 }).toBe(true)
  const liveFramesStart = roomFrames.length

  expect((await call(commander.page, c.token, 'remove-member', { incidentId, userId: responderId })).success).toBe(true)
  // Commander changes the responder-created action item after removal.
  const secret = `reassigned-after-removal-${marker}`
  expect((await call(commander.page, c.token, 'update-action-item', { actionItemId: item.data.actionItemId, assigneeId: commanderId, status: 'done' })).success).toBe(true)
  expect((await call(commander.page, c.token, 'add-finding', { incidentId, body: secret, requestId: randomUUID() })).success).toBe(true)
  await responder.page.waitForTimeout(3_000)

  // The removed member's own membership row update IS expected (status → removed).
  await expect(responder.page.getByText('You were removed from this incident')).toBeVisible({ timeout: 15_000 })
  const live = roomFrames.slice(liveFramesStart).join('\n')
  expect(live, 'no new incident content after removal').not.toContain(secret)
  expect(live, 'no updates to rows the responder created').not.toContain(item.data.actionItemId)
  responder.page.off('websocket', onRoomSocket)

  // Fresh subscription after removal (simulates a hand-written client): reload and capture.
  const fresh: string[] = []
  responder.page.on('websocket', (ws) => ws.on('framereceived', (f) => fresh.push(String(f.payload))))
  await responder.page.reload()
  await expect(responder.page.getByTestId('incident-no-access')).toBeVisible({ timeout: 15_000 })
  await responder.page.waitForTimeout(2_000)
  const freshText = fresh.join('\n')
  expect(freshText, 'own finding not re-served').not.toContain(`finding ${marker}`)
  expect(freshText, 'own action item not re-served').not.toContain(`action ${marker}`)
  expect(freshText, 'nothing from this incident re-served').not.toContain(incidentId)

  // Direct action requests are refused, and replaying the used invite does not undo removal.
  expect((await call(responder.page, r.token, 'add-finding', { incidentId, body: 'x', requestId: randomUUID() })).success).toBe(false)
})

test('SECURITY: replaying an already-used invite cannot undo a removal', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional replay incident ${Date.now()}`)
  const token = await apiInvite(commander.page, c.token, incidentId)
  const r = await session(responder.page)
  expect((await call(responder.page, r.token, 'redeem-invite', { token })).success).toBe(true)
  const responderId = await userIdOf(responder.page, incidentId, r.token)
  expect((await call(commander.page, c.token, 'remove-member', { incidentId, userId: responderId })).success).toBe(true)
  const replay = await call(responder.page, r.token, 'redeem-invite', { token })
  expect(replay.success).toBe(false)
  if (!replay.success) expect(replay.code).toBe('invite_used')
  expect((await call(responder.page, r.token, 'add-finding', { incidentId, body: 'x', requestId: randomUUID() })).success).toBe(false)
})

test('SECURITY: client-supplied identity fields are ignored (spoofing)', async ({ users }) => {
  const [commander, , outsider] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const o = await session(outsider.page)
  const outsiderId = await userIdOf(outsider.page, 'n/a', o.token)
  const commanderId = await userIdOf(commander.page, 'n/a', c.token)
  const title = `Fictional spoof incident ${Date.now()}`
  const res = await call<{ incidentId: string }>(commander.page, c.token, 'create-incident', {
    title, severity: 'SEV3', requestId: randomUUID(), commanderId: outsiderId, userId: outsiderId, role: 'responder',
  })
  expect(res.success).toBe(true)
  if (!res.success) return
  const incidentId = res.data.incidentId
  // Finding with a forged authorId.
  expect((await call(commander.page, c.token, 'add-finding', { incidentId, body: `spoof ${title}`, requestId: randomUUID(), authorId: outsiderId })).success).toBe(true)

  const frames: string[] = []
  commander.page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))))
  await commander.page.goto(`/incidents/${incidentId}`)
  await expect(commander.page.getByTestId('my-role')).toHaveText('You are the commander', { timeout: 15_000 })
  await expect(commander.page.getByTestId('timeline')).toContainText(`spoof ${title}`)
  const text = frames.join('\n')
  expect(text).toContain(`"commanderId":"${commanderId}"`)
  expect(text).not.toContain(`"commanderId":"${outsiderId}"`)
  expect(text).not.toContain(`"authorId":"${outsiderId}"`)
  // The forged outsider never became a member.
  await outsider.page.goto(`/incidents/${incidentId}`)
  await expect(outsider.page.getByTestId('incident-no-access')).toBeVisible({ timeout: 15_000 })
})

/** Join `incidentId` as the responder via a fresh invite (API). Returns the responder's id. */
async function apiJoin(commander: Page, cToken: string, responder: Page, rToken: string, incidentId: string) {
  const res = await call(responder, rToken, 'redeem-invite', { token: await apiInvite(commander, cToken, incidentId) })
  if (!res.success) throw new Error(res.error)
  return userIdOf(responder, incidentId, rToken)
}

test('T04: simultaneous findings from two members are both kept', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional simultaneous incident ${Date.now()}`)
  const r = await session(responder.page)
  await apiJoin(commander.page, c.token, responder.page, r.token, incidentId)

  const marker = Date.now()
  const results = await Promise.all([
    call(commander.page, c.token, 'add-finding', { incidentId, body: `commander finding ${marker}`, requestId: randomUUID() }),
    call(responder.page, r.token, 'add-finding', { incidentId, body: `responder finding ${marker}`, requestId: randomUUID() }),
  ])
  expect(results.every((x) => x.success)).toBe(true)

  await commander.page.goto(`/incidents/${incidentId}`)
  await responder.page.goto(`/incidents/${incidentId}`)
  for (const page of [commander.page, responder.page]) {
    await expect(page.getByTestId('timeline')).toContainText(`commander finding ${marker}`, { timeout: 15_000 })
    await expect(page.getByTestId('timeline')).toContainText(`responder finding ${marker}`)
  }
})

test('T05: commander assigns an action item; assignee completes it; both see it live', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional action incident ${Date.now()}`)
  const r = await session(responder.page)
  const responderId = await apiJoin(commander.page, c.token, responder.page, r.token, incidentId)
  const commanderId = await userIdOf(commander.page, incidentId, c.token)

  const frames: string[] = []
  commander.page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))))
  await commander.page.goto(`/incidents/${incidentId}`)
  await responder.page.goto(`/incidents/${incidentId}`)
  await expect(responder.page.getByTestId('my-role')).toHaveText('You are the responder', { timeout: 15_000 })

  // Names come from membership rows, not the (now private) app roster.
  await expect(commander.page.getByTestId('member-list')).toContainText('Jamie Chen', { timeout: 15_000 })
  await expect(responder.page.getByTestId('member-list')).toContainText('Alex Morgan')

  const title = `Roll back resolver config (fictional) ${Date.now()}`
  await commander.page.getByLabel('New action item').fill(title)
  await commander.page.getByLabel('Assignee', { exact: true }).selectOption({ label: 'Jamie Chen' })
  await commander.page.getByRole('button', { name: 'Add action item' }).click()

  const rItem = responder.page.getByTestId('action-item').filter({ hasText: title })
  await expect(rItem).toContainText('Assigned to Jamie Chen', { timeout: 15_000 })
  await rItem.getByRole('button', { name: `Mark done: ${title}` }).click()

  const cItem = commander.page.getByTestId('action-item').filter({ hasText: title })
  await expect(cItem.getByTestId('action-item-status')).toHaveText('done', { timeout: 15_000 })
  await expect(cItem).toContainText('Done by Jamie Chen')

  // A responder still cannot assign work to someone else by direct request.
  const forged = await call(responder.page, r.token, 'create-action-item', {
    incidentId, title: 'x', assigneeId: commanderId, requestId: randomUUID(),
  })
  expect(forged.success).toBe(false)
  if (!forged.success) expect(forged.code).toBe('forbidden')

  // Contract check for the system-writer design (see SDK_DISCOVERY §13.6): rows
  // reach clients with the system identity as creator, never a person.
  const text = frames.join('\n')
  expect(text).toContain('"createdBy":"system:resolveroom"')
  expect(text).not.toContain(`"createdBy":"${responderId}"`)
})

test('T08/T10: commander resolves in the UI; the room stays readable but frozen', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const title = `Fictional resolve incident ${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, title)
  const r = await session(responder.page)
  await apiJoin(commander.page, c.token, responder.page, r.token, incidentId)

  await commander.page.goto(`/incidents/${incidentId}`)
  await responder.page.goto(`/incidents/${incidentId}`)
  await expect(responder.page.getByTestId('my-role')).toHaveText('You are the responder', { timeout: 15_000 })
  await expect(responder.page.getByTestId('status-panel')).toHaveCount(0) // commander-only control

  await commander.page.getByRole('button', { name: 'Mark mitigated' }).click()
  await expect(responder.page.getByTestId('incident-status')).toHaveText('mitigated', { timeout: 15_000 })

  const note = `Rolled back resolver config (fictional) ${Date.now()}`
  await commander.page.getByRole('button', { name: 'Resolve incident' }).click()
  await commander.page.getByLabel('Resolution note (required)').fill(note)
  await commander.page.getByRole('button', { name: 'Confirm resolution' }).click()

  for (const page of [commander.page, responder.page]) {
    await expect(page.getByTestId('incident-status')).toHaveText('resolved', { timeout: 15_000 })
    await expect(page.getByTestId('frozen-banner')).toContainText(note)
    await expect(page.getByPlaceholder('What did you find?')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add action item' })).toHaveCount(0)
  }
  await expect(commander.page.getByTestId('status-panel')).toHaveCount(0)
  await expect(commander.page.getByRole('button', { name: 'Generate invite link' })).toHaveCount(0)

  // Readable after reload.
  await responder.page.reload()
  await expect(responder.page.getByTestId('incident-title')).toHaveText(title, { timeout: 15_000 })
  await expect(responder.page.getByTestId('frozen-banner')).toContainText(note)

  // Frozen on the server, not just hidden.
  for (const [page, token, name, params] of [
    [responder.page, r.token, 'add-finding', { incidentId, body: 'late', requestId: randomUUID() }],
    [commander.page, c.token, 'add-finding', { incidentId, body: 'late', requestId: randomUUID() }],
    [commander.page, c.token, 'update-status', { incidentId, status: 'investigating' }],
    [commander.page, c.token, 'create-action-item', { incidentId, title: 'late', requestId: randomUUID() }],
    [commander.page, c.token, 'create-invite', { incidentId }],
  ] as const) {
    const res = await call(page, token, name, params)
    expect(res.success, name).toBe(false)
    if (!res.success) expect(res.code, name).toBe('frozen')
  }

  // A repeated resolution is safe: success, no second event, note unchanged.
  const again = await call<{ alreadyResolved: boolean }>(commander.page, c.token, 'resolve-incident', { incidentId, resolutionNote: 'second note' })
  expect(again.success && again.data.alreadyResolved).toBe(true)
  await expect(commander.page.getByTestId('timeline').getByText('resolved the incident')).toHaveCount(1)
  await expect(commander.page.getByTestId('frozen-banner')).toContainText(note)
})

test('T08: concurrent resolve requests produce exactly one resolution', async ({ users }) => {
  const [commander] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional race incident ${Date.now()}`)
  const notes = ['note A (fictional)', 'note B (fictional)', 'note C (fictional)']
  const results = await Promise.all(
    notes.map((n) => call<{ alreadyResolved: boolean }>(commander.page, c.token, 'resolve-incident', { incidentId, resolutionNote: n })),
  )
  expect(results.every((x) => x.success)).toBe(true)
  const winners = results.filter((x) => x.success && !x.data.alreadyResolved)
  expect(winners).toHaveLength(1) // exactly one claim insert can succeed

  await commander.page.goto(`/incidents/${incidentId}`)
  await expect(commander.page.getByTestId('incident-status')).toHaveText('resolved', { timeout: 15_000 })
  const resolvedEvents = commander.page.getByTestId('timeline').locator('li', { hasText: 'resolved the incident' })
  await expect(resolvedEvents).toHaveCount(1)
  // The stored note is the winning claim's note, whichever request won.
  const eventText = await resolvedEvents.innerText()
  const winningNote = notes.find((n) => eventText.includes(n))
  expect(winningNote).toBeDefined()
  await expect(commander.page.getByTestId('frozen-banner')).toContainText(winningNote!)
})

test('T09: invalid input and a network failure give useful errors without losing input', async ({ users }) => {
  const [commander] = await users(ACCOUNTS)
  const c = await session(commander.page)
  for (const params of [
    { title: '', severity: 'SEV2', requestId: randomUUID() },
    { title: 'x'.repeat(121), severity: 'SEV2', requestId: randomUUID() },
    { title: 'ok', severity: 'SEV9', requestId: randomUUID() },
    { title: 'ok', severity: 'SEV2', requestId: 'not-a-uuid' },
  ]) {
    const res = await call(commander.page, c.token, 'create-incident', params)
    expect(res.success).toBe(false)
    if (!res.success) expect(res.code).toBe('invalid_input')
  }

  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional offline incident ${Date.now()}`)
  await commander.page.goto(`/incidents/${incidentId}`)
  await expect(commander.page.getByTestId('my-role')).toHaveText('You are the commander', { timeout: 15_000 })

  const finding = `Typed while offline (fictional) ${Date.now()}`
  await commander.context.setOffline(true)
  await commander.page.getByPlaceholder('What did you find?').fill(finding)
  await commander.page.getByRole('button', { name: 'Post finding' }).click()
  await expect(commander.page.getByRole('alert')).toContainText('Network error', { timeout: 15_000 })
  await expect(commander.page.getByPlaceholder('What did you find?')).toHaveValue(finding)
  const bannerShown = await commander.page.getByTestId('connection-banner').isVisible()
  test.info().annotations.push({ type: 'observation', description: `connection banner visible while offline: ${bannerShown}` })

  await commander.context.setOffline(false)
  await commander.page.getByRole('button', { name: 'Post finding' }).click()
  await expect(commander.page.getByTestId('timeline')).toContainText(finding, { timeout: 15_000 })
  await expect(commander.page.getByTestId('timeline').getByText(finding)).toHaveCount(1)
  await expect(commander.page.getByPlaceholder('What did you find?')).toHaveValue('')
})

test('PRIVACY: the app roster does not reveal other users to someone who shares no incident', async ({ users }) => {
  const [, , outsider] = await users(ACCOUNTS)
  const o = await session(outsider.page)
  await expect(outsider.page.getByRole('heading', { name: 'Incidents' })).toBeVisible({ timeout: 15_000 })
  await outsider.page.waitForTimeout(3_000)
  const text = o.frames.join('\n')
  // Sanity: roster frames do carry names (the caller's own), so the checks below are not vacuous.
  expect(text, 'own name present in roster').toContain('Taylor Brooks')
  expect(text).not.toContain('Alex Morgan')
  expect(text).not.toContain('Jamie Chen')
})

/** True when neither the page nor the app's scrolling <main> scrolls sideways. */
async function noHorizontalScroll(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const main = document.querySelector('main')
    const doc = document.documentElement
    return doc.scrollWidth <= window.innerWidth && (!main || main.scrollWidth <= main.clientWidth)
  })
}

test('MOBILE: 375px phone layout stacks timeline, actions and members with no sideways scroll', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  for (const p of [commander.page, responder.page]) await p.setViewportSize({ width: 375, height: 812 })
  const c = await session(commander.page)
  // Long unbroken text is the usual cause of sideways scrolling on phones.
  const longWord = 'resolver-' + 'x'.repeat(80)
  const incidentId = await apiCreateIncident(commander.page, c.token, `Fictional mobile incident ${longWord}`)
  const r = await session(responder.page)
  const responderId = await apiJoin(commander.page, c.token, responder.page, r.token, incidentId)
  await call(responder.page, r.token, 'add-finding', { incidentId, body: `See https://status.example.test/${longWord}`, requestId: randomUUID() })
  await call(commander.page, c.token, 'create-action-item', { incidentId, title: `Check ${longWord}`, assigneeId: responderId, requestId: randomUUID() })

  await commander.page.goto('/home')
  await expect(commander.page.getByTestId('incident-list')).toContainText(longWord, { timeout: 15_000 })
  expect(await noHorizontalScroll(commander.page), 'dashboard').toBe(true)
  await commander.page.screenshot({ path: 'test-results/mobile/dashboard.png', fullPage: true })

  for (const [who, page] of [['commander', commander.page], ['responder', responder.page]] as const) {
    await page.goto(`/incidents/${incidentId}`)
    await expect(page.getByTestId('action-items')).toContainText(longWord, { timeout: 15_000 })
    expect(await noHorizontalScroll(page), `${who} room`).toBe(true)
    const y = async (name: string) => (await page.getByRole('heading', { name }).boundingBox())!.y
    const [timeline, actions, members] = [await y('Timeline'), await y(/^Action items/), await y(/^Members/)]
    expect(timeline).toBeLessThan(actions)
    expect(actions).toBeLessThan(members)
    await page.screenshot({ path: `test-results/mobile/room-${who}.png`, fullPage: true })
  }
})

test('KEYBOARD: create and resolve an incident without a mouse; focus is visible and returns after cancel', async ({ users }) => {
  const [commander] = await users(ACCOUNTS)
  const page = commander.page
  await page.goto('/home')
  const newButton = page.getByRole('button', { name: 'New incident' }).first()
  await expect(newButton).toBeVisible({ timeout: 15_000 })
  await newButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Title')).toBeFocused() // the form takes focus when it opens

  const title = `Fictional keyboard incident ${Date.now()}`
  await page.keyboard.type(title)
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Description')).toBeFocused()
  await page.keyboard.press('Tab')
  const severity = page.getByLabel('Severity')
  await expect(severity).toBeFocused()
  // Native controls get a visible focus ring under keyboard focus.
  expect(await severity.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Create incident' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('incident-title')).toHaveText(title, { timeout: 15_000 })

  const resolve = page.getByRole('button', { name: 'Resolve incident' })
  await resolve.focus()
  await page.keyboard.press('Enter')
  const note = page.getByLabel('Resolution note (required)')
  await expect(note).toBeFocused()
  await page.keyboard.press('Tab') // Confirm (disabled while empty, so skipped) → Cancel
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(resolve).toBeFocused() // focus returns to the control that opened the form

  await page.keyboard.press('Enter')
  await expect(note).toBeFocused()
  await page.keyboard.type('Fixed by keyboard-only test (fictional)')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Confirm resolution' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('incident-status')).toHaveText('resolved', { timeout: 15_000 })
})
