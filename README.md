# ResolveRoom

**From incident to resolution, together.** ResolveRoom is a small collaborative incident-response workspace. A commander opens an incident and invites responders. Everyone sees findings, action items and status changes live, and the commander resolves the incident with a note. Resolved rooms stay readable but are frozen.

All demo data is fictional.

- **Live URL:** https://resolveroom.app.space
- **Repository:** https://github.com/shyamrachna25/resolveroom

## Built with

| Package | Version |
|---|---|
| `deepspace` SDK | **0.44.2** (pinned exactly) |
| React / React Router | ^19 / ^7 |
| Hono (worker routes) | ^4.13 |
| zod (input validation) | ^4.5 |
| Vite / Tailwind | ^8 / ^4 |
| vitest / Playwright | ^4.1 / ^1.50 |

Runs on Cloudflare Workers and Durable Objects through the DeepSpace scaffold. There is no external database and no external auth provider.

## DeepSpace platform features used

| Feature | Where | What it does here |
|---|---|---|
| **Authentication** | `useAuth`, `AuthOverlay`, JWT verified by the worker | Sign-in; every action takes the caller's id from the verified token |
| **Persistent records** | 5 collections in `src/schemas/incident-schemas.ts` | incidents, team_members, timeline_events, action_items, invites |
| **Realtime subscriptions** | `useQuery` in `src/incidents/hooks.ts` | Live updates in every open session without refresh |
| **Native permissions** | `read: 'team'` + `teamField`, `team_members`, `roster: 'read-policy'` | The record room filters every query and every broadcast per socket, so outsiders never receive incident rows |
| **Server actions** | `POST /api/actions/:name`, `src/actions/incidents.ts` | The only write path: validation, role checks, state transitions |

No paid integrations are used.

## Getting started

```bash
npm install
npx deepspace auth login        # developer sign-in (once)
npm run dev                     # deepspace dev start → http://localhost:5173
```

To try the full journey you need two accounts, for example two browser profiles:

1. **Account A:** New incident → title, severity → Create. You are now the commander.
2. **A:** Generate invite link → copy it. The link is single use, expires in 72 hours, and the token lives in the URL fragment.
3. **Account B:** open the link → Join incident. B is now a responder.
4. **Both:** post findings. Each one appears in the other window without refreshing.
5. **A:** add an action item assigned to B. **B:** Mark done. A sees "Done by …".
6. **A:** Mark mitigated → Resolve incident → enter a note → Confirm. Both rooms become read-only.

## Architecture

```
Browser (React)
  ├─ reads:  useQuery(...) ──WebSocket──▶ RecordRoom Durable Object
  │                                       (filters every row per socket with 'team' RBAC)
  └─ writes: POST /api/actions/<name> (Bearer JWT)
                 └─▶ worker: verify JWT → zod validate → load membership
                     → policy check → write records (as the system identity)
                     → RecordRoom broadcasts to every authorized socket
```

- **Clients cannot write anything.** Every collection grants `create/update/delete: false` to every role, so all mutations go through server actions.
- **Policy lives in one place.** `src/incidents/policy.ts` holds pure functions (`can`, `canTransition`, `canAssign`, `canUpdateActionItem`, `checkInvite`). The server enforces them; the UI calls the same functions only to decide which controls to show.
- **Rows are written by a system identity** (`system:resolveroom`, `src/server/incidents/system-tools.ts`).
  - The SDK's team rule always lets a row's *creator* read it. Writing as the caller would therefore let removed members keep reading what they wrote.
  - With the system identity as creator, an active membership is the only thing that grants a person access. Removal revokes access completely (verified at runtime).
  - The review of this design is in `docs/SDK_DISCOVERY.md` §13.6.

### Roles and permissions

| Capability | Commander | Responder | Outsider |
|---|---|---|---|
| Read the room, receive live updates | ✅ | ✅ | ❌ (receives no rows) |
| Post findings | ✅ | ✅ | ❌ |
| Create action items | ✅ (assign anyone) | ✅ (self or unassigned) | ❌ |
| Complete / reopen an action item | ✅ any | ✅ only items assigned to them | ❌ |
| Reassign action items | ✅ | ❌ | ❌ |
| Change status (investigating ↔ mitigated) | ✅ | ❌ | ❌ |
| Resolve (note required) | ✅ | ❌ | ❌ |
| Invite / remove members | ✅ | ❌ | ❌ |

- A resolved incident is frozen: the server rejects every change with `frozen`.
- Non-members get `not_found`, the same answer as for an id that doesn't exist, so a known incident id reveals nothing.

### Consistency without transactions

The SDK has no multi-record transactions.

- **One-time operations** (create incident, redeem invite, resolve) claim a unique `dedupeKey` first, through a `uniqueOn` check-and-insert that is atomic inside the record room. They then apply the change in an order that is safe to retry.
- **Deterministic ids** derived from a client request id make retries and double-submits idempotent.

Details are in `docs/SDK_DISCOVERY.md` §12.

## Tests

```bash
npx tsc --noEmit
npx eslint .
npx vitest run                         # unit: policy, actions (in-memory store), schemas via the SDK's own canRead/lintSchemas
npx deepspace test run all --port 5180 # Playwright against the real local runtime, 3 real test accounts
```

The e2e suite needs three local test accounts named **Alex Morgan** (commander), **Jamie Chen** (responder) and **Taylor Brooks** (outsider):

```bash
npx deepspace test accounts create --email <name>@deepspace.test --name "<Name>" --password-stdin
```

`deepspace test run` starts its own server. Stop `npm run dev` first, or the runner refuses to start.

**Latest results** (2026-11-27, local runtime; see `docs/TEST_LOG.md`):
- **Unit:** 49/49.
- **E2E:** `deepspace test run all` passes **29/29**: smoke 6, api 2, collab 3, incidents 18.
- Covered: T01–T10 from the spec, plus removal revocation, invite replay, identity spoofing, roster privacy, a 375px mobile layout check and a keyboard-only flow.

## Known limitations and tradeoffs

- **Invite links are bearer links.** Anyone signed in who holds an unused, unexpired link can join as a responder. The link is not bound to an email address.
- **The system writer relies on an internal SDK contract.** It calls the record room's tools endpoint the same way the scaffold's own `createActionTools` does, with a non-user id as `X-User-Id`. This is documented as RBAC-off for server actions, but the custom identity is not documented.
  - The SDK version is pinned, and an e2e test asserts the `createdBy` contract.
  - The fallback is to write as the incident commander (§13.6).
- **SDK issue: no resubscribe on membership change.** The SDK never re-runs an open query when the caller gains access (§13.3). The dashboard works around this by giving each incident its own subscription.
- **SDK issue: `teamField: '_rowId'` doesn't work** for per-record checks (§13.4). An explicit `incidentId` column is used instead.
- **No multi-record transactions.** There is a short window between a resolution being claimed and the incident's status changing; retrying the resolve repairs it.
- **Partial-failure recovery is only simulated** with injected faults in unit tests. It is not exercised against the real runtime.
- **Removed members keep what their client already downloaded.** The UI hides it immediately, and the server sends nothing new.
- **Authorization errors return HTTP 200** with `{ success: false, code }`, because the scaffold's action route is unchanged.
- **No rate limits** on findings or incident creation.
- **The AI postmortem is not implemented yet.** It is optional in the spec.

## Docs

- `docs/PROJECT_SPEC.md`: product spec and acceptance tests.
- `docs/SDK_DISCOVERY.md`: SDK findings, with verified vs assumed facts, reproductions and design reviews.
- `docs/TEST_LOG.md`: every test run with its actual result.
- `docs/AGENT_LOG.md`: what the coding agent changed, per phase.
