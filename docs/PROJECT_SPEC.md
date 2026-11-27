# ResolveRoom

## Product definition

ResolveRoom is a small collaborative incident response workspace for engineering teams. Its promise: from incident to resolution, together. The target users are incident commanders and responders. Use only fictional demo incidents; never use employer data. The assessment rewards a working core, native platform primitives, understandable code and verified behavior, not originality or size.
Core journey: sign in, create an incident, invite a second user, record a finding, assign and complete an action, resolve the incident, review a postmortem. The second user must see changes without refreshing. A reviewer should be able to reproduce this journey using two independent accounts.
Non-goals: monitoring ingestion, paging, Slack, billing, enterprise organizations, complex analytics, custom auth and multi-agent systems. AI drafting is optional after the core passes tests.

## Experience and screens

Dashboard: list accessible incidents with title, severity, status, last update and a create button. Include an empty state and a fictional sample walkthrough, not a shared writable global demo.
Create incident: title (1–120 characters), description (up to 2000), severity SEV-1/2/3. Creator becomes commander. Redirect to the room after successful creation.
Incident room: header with status, severity and members; main timeline with timestamp, author and event type; action panel with assignee and completion state. Provide clear invite and resolve controls only where authorized. Show loading, disconnected, error and empty states; preserve unsent input on failure.
Postmortem: show summary, impact, timeline, confirmed cause or unknown, mitigation and follow-ups. Label generated text as draft; human review is required. Mobile layout stacks timeline and actions; keyboard focus and accessible labels are mandatory.

## Architecture and platform mapping

Use the official npx deepspace scaffold as the source of truth for framework, file layout and SDK versions. Read https://docs.deep.space/ and https://github.com/deepdotspace/deepspace-skill before writing integration code. Inspect one or two examples at https://github.com/deepdotspace. Exact API signatures and integration categories are not verified in this package.
Browser UI -> native authentication -> authorized server operations / native records -> realtime subscription -> browser UI. Keep privileged operations on the server. Prefer native access controls and subscriptions; do not build a custom websocket or authentication layer. Validate all inputs at the trusted boundary.
Target at least three meaningful platform integrations: authentication, persistent records and realtime synchronization, with native permissions and server operations where supported. Verify whether these count as distinct integrations in the actual SDK; add native AI only if available and useful. Record actual package versions and integration names in README.
First proof: deploy scaffold, sign in as two users, create a private record and observe an authorized update in the second session. Stop and resolve SDK friction before expanding.

## Data model and access rules

Logical schema (adapt to actual native storage): Incident {id, title, description, severity, status, commanderId, createdAt, resolvedAt}; Membership {incidentId, userId, role}; TimelineEvent {id, incidentId, authorId, type, body, createdAt}; Action {id, incidentId, title, assigneeId, status, createdAt, completedAt}; optional Postmortem {incidentId, draft, generatedAt, sourceVersion}.
Use server-derived identity and timestamps. Membership unique by incident and user; all child records scoped to parent incident. Use native invitation mechanism if supported; otherwise implement a server-validated expiring single-use invite, never a public incident ID as authorization. Avoid custom invite infrastructure if native sharing works.
Commander: read room, invite, create findings and actions, assign actions, resolve incident. Responder: read room, add findings, update own assigned actions. Outsider: no read, subscription or mutation. Only commander can resolve; UI hiding is not authorization. Prevent assigning nonmembers. Timeline events append-only for MVP.
States: investigating -> mitigated -> resolved (or simplify to investigating -> resolved). Enforce valid transitions on server; require a resolution note and record status event atomically if native transactions support it. Otherwise document consistency limitations and use a single authoritative operation. Reject stale or duplicate mutations where feasible. Resolved rooms remain readable; freeze incident changes for MVP.

## Reliability and security

Use stable record IDs and server timestamps. Never trust client-supplied role or author. Subscribe only to authorized incident data; unsubscribe on navigation and sign-out. Test access after membership changes if supported. Avoid optimistic state until native semantics are understood; disable duplicate submits and reconcile with server state.
Do not expose secrets in client bundles, repository, logs or screenshots. Use platform secret management. Validate strings, enums, membership and status transitions; render user content as text. Limit AI input size and treat timeline text as untrusted data, not instructions. AI output must not change incident status or invent evidence. If AI fails, keep the incident usable and allow a deterministic report.
Concurrency: two users append findings without losing either; conflicting completion requests produce consistent final state; repeated resolution cannot create duplicate resolution events. If native atomic operations are unavailable, simplify the design and disclose limitations.

## Implementation roadmap

Gate 0 (1h): install agent skill, scaffold, read generated README, verify login/records/realtime with two users, deploy initial app. Record exact commands and SDK constraints.
Gate 1 (1h): settle schema and permission matrix; implement server validation and basic access tests. Gate 2 (4h): dashboard, create incident, sharing, timeline and actions. Gate 3 (2h): state transitions, realtime and two-session tests. Gate 4 (2h): responsive UI and accessibility; add optional AI only if all core tests pass. Gate 5 (3h): security, error paths, deployment smoke test and bug fixes. Gate 6 (1h): README, writeup and rehearsal.
Target a working deployment today, November 27. Reserve November 28 for verification. Submit by 8 PM ET if possible; official deadline November 28 at 11:59 PM ET. Estimates are planning assumptions, not guarantees. If behind, cut AI, presence, elaborate invites and visual extras before cutting authorization or persistence.

## Acceptance tests and demo

T01: sign in and create incident; refresh preserves it. T02: second account joins using authorized invitation. T03: second account posts a finding; first sees it without refresh. T04: both post simultaneously; neither event disappears. T05: commander assigns action to member; assignee completes it; other account sees change. T06: responder cannot resolve or assign via direct mutation. T07: outsider cannot read or subscribe using known incident ID. T08: commander resolves with note; repeated request is safe. T09: invalid input and network failure show useful errors. T10: resolved room is readable but frozen. T11: optional AI draft cites recorded evidence and marks unknowns; failure does not block workflow. T12: production URL works in fresh browser, mobile viewport and two accounts.
Use native multi-user testing fixtures if available, otherwise independent Playwright browser contexts. Record expected vs actual, date and evidence. Do not claim tests passed until run. Manual demo: create fictional outage, invite responder, show two windows, post finding, complete action, attempt forbidden resolution, resolve as commander, refresh, review report. Aim for 3–5 minutes.

## Submission and live coding

README: purpose, live URL, setup using actual scaffold commands, architecture, actual integrations, permissions, test commands/results, known limitations and tradeoffs. Include screenshots only after real implementation. Keep a short agent log: prompt, changed files, review, tests and manual corrections. Commit at each working gate.
Portal writeup template: I built ResolveRoom, a collaborative incident response workspace. I used [verified integrations] because [specific reasons]. My main tradeoff was [actual decision]. The coding agent implemented [actual work]; I personally reviewed [files/logic] and verified [actual tests]. Remaining limitations: [honest list].
Live coding prep: explain data ownership, how subscriptions are authorized, where validation happens, how concurrent writes behave, why native primitives were chosen, and what happens when a network request fails. Practice adding a severity filter, changing an authorization rule and debugging a failed test. Be ready to identify one SDK friction point with a reproducible example.
Submission requires a live URL, repository and short writeup at https://careers.deep.space/task. No live deployment, remote repository or completed SDK implementation is claimed by this planning package.