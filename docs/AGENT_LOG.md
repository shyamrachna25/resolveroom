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
