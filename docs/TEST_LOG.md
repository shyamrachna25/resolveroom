# Verification log

Only results that were actually observed are recorded. "Not run" means there is no evidence yet.

Levels:
- **Unit:** vitest against the pure policy, the SDK's own `canRead`/`lintSchemas`, or an in-memory model of the RecordRoom write path (`src/server/incidents/fake-tools.test-helper.ts`).
- **E2E:** Playwright through `deepspace test run`, with the real local RecordRoom runtime and 3 real test accounts.
- **Manual:** a person in a browser.

All runs below were executed by the Claude Code agent. None are reported as performed by the developer.

## Phase 1.1 — 2026-11-27

### Static and unit checks (after fixes)

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | Pass |
| Lint | `npx eslint .` | Pass |
| Unit | `npx vitest run` | **47/47 pass** (5 files) |

### E2E runs

| Run | Command | Result |
|---|---|---|
| 1, before fixes | `npx deepspace test run tests/incidents.spec.ts` | 7/7 pass (the original Phase 1 spec) |
| 2, new security test, before the fix | `npx deepspace test run tests/incidents.spec.ts --grep SECURITY` | **1 FAILED**: "own finding not re-served". The removed responder's fresh subscription returned their finding, their events and their action item, including post-removal edits. The leak is confirmed (see SDK_DISCOVERY §13.1). |
| 3, after fixes | `npx deepspace test run tests/incidents.spec.ts` | **10/10 pass** |
| 4, full suite | `npx deepspace test run all` | **21/21 pass**: smoke 6, api 2, collab 3, incidents 10 |

Accounts were selected by name: Alex Morgan (commander), Jamie Chen (responder), Taylor Brooks (outsider).

### Acceptance criteria → evidence

| Criterion | Unit | E2E (real runtime) | Status |
|---|---|---|---|
| Incident creation + persistence after refresh | ✅ | ✅ T01 | **Verified** |
| Creator becomes commander | ✅ | ✅ T01 (`You are the commander`) | **Verified** |
| Outsider cannot read / subscribe (no frames carry title or id) | ✅ | ✅ T07 | **Verified** |
| Outsider direct action requests → `not_found` | ✅ | ✅ T07 | **Verified** |
| Responder commander-only actions → `forbidden` | ✅ | ✅ T06 | **Verified** |
| Invitation create + redeem grants responder access | ✅ | ✅ T02 | **Verified** |
| Invalid token rejected | ✅ | ✅ | **Verified** |
| Reused token rejected | ✅ | ✅ (concurrent loser gets `invite_used`) | **Verified** |
| Expired token rejected | ✅ | — (no way to advance time against the runtime) | Unit only |
| Concurrent redemption → exactly one success | ✅ (5 users) | ✅ (2 users) | **Verified** |
| Realtime findings across sessions | — | ✅ T03 | **Verified** |
| Realtime membership update (commander sees new member) | — | ✅ T02 | **Verified** |
| Removal revokes server-side access (queries, broadcasts, actions) | ✅ | ✅ SECURITY test (failed before the fix, passes after) | **Verified after fix** |
| Removed member's UI hides cached data live | — | ✅ removal test | **Verified** |
| Replaying a used invite cannot undo removal | ✅ | ✅ | **Verified after fix** |
| Identity spoofing (`commanderId`, `userId`, `role`, `authorId` in params) ignored | ✅ | ✅ | **Verified** |
| Unauthenticated action → 401 | — | Phase 1 in-app browser check | Observed |
| Partial-failure recovery (create / redeem / resolve) | ✅ injected faults | — | Simulated only |
| Concurrent resolve → one event, winner's note | ✅ | — | Unit only |
| Resolved incident frozen | ✅ | — | Unit only (no resolve UI yet) |
| SDK `_rowId` | ✅ reproduced with SDK `canRead` | — | Reproduced |
| SDK `UserId` resubscribe | — | ✅ reproduced: `resubscribe=false dashboardUpdated=false` | Reproduced (behaviour), cause found by reading the source |
| T04, T05, T09, T11, T12 | — | — | Not run (later phases) |

## Phase 1 — 2026-11-27 (superseded by the results above)
- tsc pass, eslint pass, vitest 39/39.
- E2E could not run at the time: there were no accounts, and the dev server held the Vite lock.
