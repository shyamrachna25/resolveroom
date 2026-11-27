# Agent contribution log

| Date | Phase/prompt | Files changed | My review or correction | Test evidence |
|---|---|---|---|---|
| 2026-11-27 | Phase 0 — discovery (Claude Code) | `docs/SDK_DISCOVERY.md` (new) | _Developer to fill in_ | Read-only CLI checks + SDK source reading; no app code changed |
| 2026-11-27 | Phase 1 — secure foundation (Claude Code) | See below | _Developer to fill in — not yet reviewed_ | tsc ✅, eslint ✅, vitest 39/39 ✅; e2e written but **not run** (see TEST_LOG.md) |

## Phase 1 detail (agent-reported)

**New**
- `src/incidents/model.ts` — collection names, enums, limits, record types.
- `src/incidents/policy.ts` — pure capability matrix, transitions, invite checks.
- `src/incidents/validation.ts` — zod input schemas for every action.
- `src/incidents/api.ts` — `callAction` (Bearer-token POST), invite link + pending-invite storage.
- `src/incidents/hooks.ts` — `useMyIncidents`, `useIncidentRoom` (native `useQuery`, gated on own active membership).
- `src/incidents/format.ts` — display helpers.
- `src/schemas/incident-schemas.ts` — 5 collections (`incidents`, `team_members`, `timeline_events`, `action_items`, `invites`).
- `src/server/incidents/access.ts` — `requireCapability`, `fail/ok`, `guarded`, `must`, `isDuplicate`.
- `src/server/incidents/crypto.ts` — token generation, SHA-256 hashing, deterministic ids.
- `src/actions/incidents.ts` — 9 server actions.
- `src/pages/(app)/(protected)/incidents/[incidentId].tsx` — incident room.
- `src/pages/(app)/invite.tsx` — invitation redemption.
- Tests: `src/incidents/policy.test.ts`, `src/actions/incidents.test.ts`, `src/schemas/incident-schemas.test.ts`, `src/server/incidents/fake-tools.test-helper.ts`, `tests/incidents.spec.ts`.

**Modified**
- `src/schemas.ts` (register schemas), `src/actions/index.ts` (register actions), `src/pages/(app)/home.tsx` (placeholder → dashboard), `src/nav.ts` (label "Home" → "Incidents").

**Not touched:** `worker.ts`, `wrangler.toml`, `src/server/*-routes.ts`, auth, `AGENTS.md`, `CLAUDE.md`, test config, `node_modules`.

## Phase 1.1 — runtime verification and security review (Claude Code, 2026-11-27)

| Files changed | Why | Evidence |
|---|---|---|
| `src/server/incidents/system-tools.ts` (new) | System-writer record tools: no person is ever `createdBy`, which closes the confirmed leak to removed members | SECURITY e2e failed before, passes after |
| `src/actions/incidents.ts` | Use system tools through `buildIncidentActions`. Set `commanderId`/`authorId`/`userId` explicitly from the verified caller. Refuse invite replay by a removed member. | Unit + e2e |
| `src/actions/index.ts` | Wire `buildIncidentActions(createSystemRecordTools)` | e2e |
| `src/server/incidents/access.ts` | Type the helpers against `RecordTools` | tsc |
| `src/schemas/incident-schemas.ts` | Drop `userBound` (it would stamp the sentinel). Add `ownerField: 'userId'` on `team_members`. | SDK lint test clean |
| `src/server/incidents/fake-tools.test-helper.ts` | Write-fault injection for recovery tests | — |
| `src/actions/incidents.test.ts`, `src/schemas/incident-schemas.test.ts` | System-writer, replay, recovery and owner-clause tests | 47/47 |
| `tests/incidents.spec.ts` | Named account selectors. Fixed the live-socket capture. Added 3 SECURITY tests. | 10/10 |
| `docs/SDK_DISCOVERY.md` §13, `docs/TEST_LOG.md` | Findings | — |

Developer review: _not yet reported_.

## Phase 2: collaboration UI (Claude Code, 2026-11-27, uncommitted)

| Files changed | Why | Evidence |
|---|---|---|
| `src/incidents/components/StatusPanel.tsx` (new) | Commander status change (investigating ↔ mitigated) and resolve with a required note | E2E T08/T10 + concurrent resolve pass |
| `src/incidents/components/ActionItemsPanel.tsx` (new) | List, create, assign and complete action items, gated by `canAssign` / `canUpdateActionItem` | E2E T05 passes |
| `src/incidents/components/ConnectionBanner.tsx` (new) | Disconnected / connecting state from `useRecordContext().status` | Observation in T09 |
| `src/incidents/hooks.ts` | Per-incident dashboard subscriptions, a workaround for SDK §13.3. Room `nameOf` built from membership display names. | Dashboard e2e passes |
| `src/pages/(app)/home.tsx` | Dashboard rows mount per-membership subscriptions. Sample walkthrough on the empty state. | — |
| `src/pages/(app)/(protected)/incidents/[incidentId].tsx` | Wire the new panels. Frozen banner test id. Mobile order: timeline, then actions, then members. | — |
| `src/schemas/incident-schemas.ts`, `src/incidents/model.ts` | `team_members.displayName` column; stale `userBound` comments fixed | SDK lint test clean |
| `src/schemas/users-schema.ts` | `roster: 'read-policy'` stops leaking every user's name and id | PRIVACY e2e passes; fails with the old setting (negative control) |
| `src/actions/incidents.ts` | Server copies `displayName` from the caller's own `users` row on create, join and rejoin | Unit, 49/49 |
| `src/actions/incidents.test.ts` | Display-name tests; exact-shape assertion updated | 49/49 |
| `tests/incidents.spec.ts` | T04, T05, T08 (UI and concurrent), T09, T10, PRIVACY, `createdBy` contract. Resubscribe probe now asserts the workaround. | 16/16; full suite 27/27 |
| `docs/SDK_DISCOVERY.md` §13.6–13.7 | System-writer review; roster and refresh notes | — |

Developer review: _not yet reported_.

## Phase 3: mobile, keyboard, README (Claude Code, 2026-11-27)

| Files changed | Why | Evidence |
|---|---|---|
| `src/incidents/components/styles.ts` (new) | Shared focus ring for native selects, inputs and links; `overflow-wrap:anywhere` for user text | KEYBOARD e2e |
| `src/pages/(app)/(protected)/incidents/[incidentId].tsx` | `minmax(0,1fr)` grid and `min-w-0` (fixes the 375px sideways scroll found by the test); wrapping; focus rings; timeline `aria-live="polite"` | MOBILE e2e failed before, passes after |
| `src/pages/(app)/home.tsx` | Title `autoFocus`; focus returns to "New incident" after Cancel; focus rings; wrapping | KEYBOARD e2e |
| `src/incidents/components/StatusPanel.tsx` | Note `autoFocus`; focus returns to "Resolve incident" after Cancel | KEYBOARD e2e |
| `src/incidents/components/ActionItemsPanel.tsx` | Focus rings, bigger select target, wrapping | MOBILE e2e |
| `tests/incidents.spec.ts` | MOBILE and KEYBOARD tests | 29/29 full suite |
| `README.md` (new) | Purpose, versions, features used, setup, architecture, permissions, tests, limitations | — |

Developer review: _not yet reported_.

## Deploy and submission prep (Claude Code, 2026-11-27)

| Step | Evidence |
|---|---|
| Added the GitHub `origin`, pushed `main`, ran `deepspace deploy` (source latched to **GitHub**, with the developer's approval) | Deploy JSON: `ok: true`, `source.provider: github`, `dirty: false` |
| Production checks while signed out: 401 on unauthenticated and forged actions; debug and tools routes 404 | `docs/TEST_LOG.md` |
| T12 two-account check on production | **Performed and reported by the developer** (PASS) |
| `README.md` live URL, `docs/SUBMISSION.md` checklist and portal writeup draft | — |

Developer review: T12 production check reported as passed. Code review not reported; the writeup leaves that line for the developer to fill in.
