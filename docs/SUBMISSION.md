# Submission

- **Live URL:** https://resolveroom.app.space
- **Repository:** https://github.com/shyamrachna25/resolveroom (public)
- **Portal:** https://careers.deep.space/task

## Checklist

- [x] **Live URL works:** the developer checked it with two accounts (T12, manual, 2026-11-27); the agent ran signed-out checks (see `docs/TEST_LOG.md`).
- [x] **Repository open to the reviewer, no secrets:** viewable while signed out of GitHub; secret scans before each commit found nothing.
- [x] **Two-account demo passes:** the developer's manual T12 on production, plus `deepspace test run all` 29/29 on the local runtime.
- [x] **README and real test results:** `README.md`, `docs/TEST_LOG.md`.
- [ ] **Writeup:** draft below. **Fill in the `[…]` line about what you personally reviewed before submitting.**
- [ ] Submit before November 28, 2026, 11:59 PM ET.

## Portal writeup (draft)

I built ResolveRoom, a collaborative incident-response workspace: "from incident to resolution, together." A commander opens an incident and invites responders with a single-use link. Everyone sees findings, assigned action items and status changes live, and the commander resolves the incident with a note. After that the room stays readable but is frozen.

I used DeepSpace authentication, persistent records, realtime subscriptions, native permissions and server actions. Together they covered everything I needed without custom auth, a database or websockets. Each part has a job:
- `read: 'team'` permissions with a `team_members` collection let the record room filter every query and every live broadcast per user. Outsiders never receive incident data.
- Server actions are the only write path. They validate input, check the caller's role and enforce state transitions.

My main tradeoff was writing all records through server actions as a dedicated system identity instead of as the calling user. The SDK's team rule always lets a row's creator read it, so with caller-written rows a removed responder kept reading their own findings, and edits others made to them. Verification caught this. With the system identity as creator, an active membership is the only thing that grants access, and removal fully revokes it. The cost is reliance on an internal SDK contract. I pinned the SDK version, added an e2e test that fails if the contract changes, and documented a fallback.

The coding agent (Claude Code) implemented the schemas, the authorization policy, the server actions, the invite flow, the UI, the unit and Playwright tests, and the docs. It also found and documented two SDK issues with reproductions:
- No resubscribe when a user's membership changes. It worked around this.
- `teamField: '_rowId'` doesn't work in per-record permission checks.

I personally reviewed […fill in: e.g. the permission schemas, the system-writer change and the invite redemption logic…]. I verified the full two-account journey on the production URL by hand. I also checked the automated results: 49 unit tests and 29 Playwright tests passing against the real local runtime with three accounts, covering outsider access, direct-request attacks, removal revocation, concurrent invites and resolves, and mobile and keyboard use.

Remaining limitations:
- Invite links are bearer links, not tied to an email.
- The SDK has no multi-record transactions, so one-time operations use atomic unique claims and steps that are safe to retry. A short window remains between a resolution being claimed and the incident's status changing.
- Partial-failure recovery is tested only with simulated faults.
- No rate limits.
- The optional AI postmortem is not implemented.
