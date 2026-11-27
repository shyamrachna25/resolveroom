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

test('SDK hypothesis: does a new member’s open socket receive records.resubscribe?', async ({ users }) => {
  const [commander, responder] = await users(ACCOUNTS)
  const c = await session(commander.page)
  const title = `Fictional resubscribe probe ${Date.now()}`
  const incidentId = await apiCreateIncident(commander.page, c.token, title)
  const r = await session(responder.page) // responder's dashboard stays open
  await responder.page.waitForTimeout(1_000)
  const before = r.frames.length

  // Redeem from a separate request, so the open dashboard socket is a bystander.
  const res = await call(responder.page, r.token, 'redeem-invite', { token: await apiInvite(commander.page, c.token, incidentId) })
  expect(res.success).toBe(true)
  await responder.page.waitForTimeout(5_000)

  const after = r.frames.slice(before)
  const gotResubscribe = after.some((f) => f.includes('records.resubscribe'))
  const listShowsIncident = (await responder.page.getByText(title).count()) > 0
  test.info().annotations.push({
    type: 'sdk-observation',
    description: `resubscribe frame received: ${gotResubscribe}; dashboard shows new incident without reload: ${listShowsIncident}`,
  })
  console.log(`[sdk-observation] resubscribe=${gotResubscribe} dashboardUpdated=${listShowsIncident}`)
  // After a reload the incident must be visible either way.
  await responder.page.reload()
  await expect(responder.page.getByText(title)).toBeVisible({ timeout: 15_000 })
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
