# Verification log

Only results that were actually observed are recorded. "Not run" means there is no evidence yet.

Levels:
- **Unit:** vitest against the pure policy, the SDK's own `canRead`/`lintSchemas`, or an in-memory model of the RecordRoom write path (`src/server/incidents/fake-tools.test-helper.ts`).
- **E2E:** Playwright through `deepspace test run`, with the real local RecordRoom runtime and 3 real test accounts.
- **Manual:** a person in a browser.

All runs below were executed by the Claude Code agent. None are reported as performed by the developer.

## Deploy and production smoke test — 2026-11-27

**Deploy:**
- `git push -u origin main`, then `npx deepspace deploy --json`.
- Result: `ok: true`, serving and data plane confirmed, release `rel_01M8FE117GZ7Y278ZEZMPAWPHV`.
- Source `github` (`shyamrachna25/resolveroom`), branch `main`, `dirty: false`, deployed from commit `547cbf5`.
- **Live URL:** https://resolveroom.app.space

Checks run by the agent, signed out only:

| Check | Result |
|---|---|
| `/`, `/home`, `/invite`, `/incidents/<id>` | 200 |
| `/api/auth/ok` | 200 |
| `POST /api/actions/create-incident` with no token | **401** `Unauthorized` |
| `POST /api/actions/add-finding` with a forged bearer token | **401** |
| `/api/debug/status` | 404 (debug routes off in production) |
| `POST /api/tools/execute` with `X-App-Action: true` and `X-User-Id: system:resolveroom` | **404**: the record room's tools API is not reachable from outside |
| Browser: signed-out `/home` | Renders the sign-in prompt; no console errors |
| Browser: signed-out `/incidents/<id>` | "Sign in to continue"; no incident data |

**T12 with two signed-in accounts on production: not run by the agent.** It would mean entering account credentials on a production site, which the agent does not do.

### T12: manual production check (performed and reported by the developer, 2026-11-27)

| Level | Who | Where | Result |
|---|---|---|---|
| **Manual** | Developer, two accounts in separate browser sessions | https://resolveroom.app.space (release `rel_01M8FE117GZ7Y278ZEZMPAWPHV`, commit `547cbf5`) | **PASS** (reported by the developer) |

The checklist run: create an incident and refresh; invite → join; members update live; a finding appears live; an assigned action item is completed and seen live; the responder sees no status or resolve controls; mitigate → resolve with a note → both rooms read-only. The developer reported that the check passed. The agent did not observe it and has no per-step evidence.

## Phase 3 (mobile, keyboard, README) — 2026-11-27

| Check | Command | Result |
|---|---|---|
| TypeScript, lint | `npx tsc --noEmit`, `npx eslint .` | Pass |
| Unit | `npx vitest run` | 49/49 pass |
| MOBILE + KEYBOARD, first run | `npx deepspace test run tests/incidents.spec.ts --port 5180 --grep "MOBILE\|KEYBOARD"` | **MOBILE FAILED**: the room scrolled sideways at 375px. The grid column was 535px because grid items default to `min-width: auto` and the timeline header lines did not wrap. KEYBOARD did not run. |
| After the fix | same | **2/2 pass** |
| Full suite | `npx deepspace test run all --port 5180` | **29/29 pass**: smoke 6, api 2, collab 3, incidents 18 |

What the new tests check:
- **MOBILE (375×812):**
  - No sideways scroll on the dashboard or in the room (commander and responder), with 80-character unbroken words in the title, a finding and an action item.
  - Timeline, then action items, then members, stacked in that order.
  - Screenshots go to `test-results/mobile/` (gitignored). The agent looked at them: text wraps and badges wrap.
- **KEYBOARD:**
  - Create an incident with Enter and Tab only. The title field takes focus when the form opens.
  - The severity `<select>` shows a focus ring (`box-shadow` is not `none`).
  - The resolve form focuses the note field; Cancel returns focus to "Resolve incident"; resolving works by keyboard.

Not covered: screen-reader output (the timeline is an `aria-live="polite"` region, but that is not tested with a real screen reader), real phones, and touch.

## Phase 2 — 2026-11-27

### Static and unit checks

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | Pass |
| Lint | `npx eslint .` | Pass |
| Unit | `npx vitest run` | **49/49 pass** (adds display-name tests) |

### E2E runs

| Run | Command | Result |
|---|---|---|
| 1–2 | `npx deepspace test run tests/incidents.spec.ts --port 5180` | Not run: refused with "Found another Vite dev process for this project at http://localhost:5173/" (a running `deepspace dev start`; the runner always owns its server). The developer stopped it. |
| 3 | same | **16/16 pass** (10 earlier tests + 6 new) |
| 4, negative control | same with `--grep PRIVACY`, `users.roster` temporarily set back to `'public-identity'` | **1 FAILED as expected**: the outsider received another user's name ("Alex Morgan") in a roster frame. The fix was restored afterwards. |
| 5, full suite | `npx deepspace test run all --port 5180` | **27/27 pass**: smoke 6, api 2, collab 3, incidents 16 |

The PRIVACY test's sanity check requires the caller's own name in the roster frames, so its "not contains" checks cannot pass vacuously.

### New acceptance evidence (real runtime, E2E)

| Criterion | Test | Status |
|---|---|---|
| T04: simultaneous findings both kept | T04 | **Verified** |
| T05: commander assigns, assignee completes, both see it live; responder can't assign others (`forbidden`) | T05 | **Verified** |
| Rows reach clients with `createdBy: system:resolveroom`, never a member id (system-writer contract) | T05 | **Verified** |
| Status change is live for the responder; status controls are hidden from responders | T08/T10 | **Verified** |
| T08: resolve in the UI with a note; repeating it is safe (one event, note unchanged) | T08/T10 | **Verified** |
| T08: 3 concurrent resolves give exactly one winner, one event, and the stored note is the winner's | T08 concurrent | **Verified** (previously unit only) |
| T10: resolved room readable after reload; UI read-only; server returns `frozen` for finding, status, action item and invite | T08/T10 | **Verified** (previously unit only) |
| T09: invalid input returns `invalid_input`; offline post shows "Network error", keeps the text, and the retry posts exactly once | T09 | **Verified** |
| Roster privacy: no other users' names reach someone who shares no incident | PRIVACY (+ negative control) | **Verified** |
| Dashboard shows a newly joined incident without reload | dashboard test (SDK still sends no resubscribe: `resubscribe=false`) | **Verified** (workaround) |
| Connection banner while offline | T09 records it as an annotation only | Not asserted |
| Expired invite, partial-failure recovery | — | Still unit only |
| Mobile layout, keyboard focus | — | Not tested |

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
| T04, T05, T09, T11, T12 | — | — | Not run in Phase 1.1 (T04, T05, T09 verified in Phase 2; T12 manual on production, see above; T11 not implemented) |

## Phase 1 — 2026-11-27 (superseded by the results above)
- tsc pass, eslint pass, vitest 39/39.
- E2E could not run at the time: there were no accounts, and the dev server held the Vite lock.
