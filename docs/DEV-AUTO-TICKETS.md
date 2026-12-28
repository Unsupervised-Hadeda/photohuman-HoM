# PhotoHuman tickets and manual review

Follow the [repository guide](../AGENTS.md). Keep one record per ticket in the
developer's chosen backlog or conversation. The developer records decisions and
status changes with date, actor and evidence. Preserve earlier decisions when
revising scope. A backlog entry starts as a proposal.

## Reusable ticket

Copy this block. Fill planning fields before approval and append results as work
progresses. Use `none` for an empty dependency list and `pending` for open decisions.

```text
ID / title / ticket revision:
Status / date / writer / branch / base commit:
Objective and exclusions:
Acceptance criteria (number each, give observable expected results):
Allowed paths (exact repository-relative files and permitted operations):
Prohibited paths and actions:
Prerequisites and dependencies (ID, required outcome, evidence, checked base):
Risks, permitted inputs, privacy limits and mitigations:
Verification (criterion -> command or manual steps -> expected result):
Developer approval to start (decision, date, ticket revision, evidence):
Status history / blockers / decision needed:
Handover (base, final diff and new files, actual results by criterion, gaps, risks):
Independent review (reviewer, date, exact changes reviewed, findings, verdict):
Human integration decision (developer, date, outcome, reason, resulting revision):
```

## Manual transitions

1. **Draft → Ready.** Confirm a measurable objective, testable criteria, explicit
   file boundaries, safe inputs and feasible checks. For each dependency verify
   the required outcome on the intended base using a commit, observed check or
   recorded decision. A closed ticket alone is insufficient. If relying on
   uncommitted work, record developer authorization and identify the exact files
   and hashes. Missing, stale or circular evidence blocks readiness. Record
   explicit developer approval of this ticket revision before marking Ready.
2. **Ready → In progress.** One writer claims one ticket. Repeat the guide's
   checkout and working-tree preflight, confirm the base and recheck dependencies.
   Preserve unrelated changes. Only listed operations are allowed. Prohibitions
   take precedence. Keep fixtures synthetic and private material out of evidence.
3. **Blocked.** Stop affected work on ambiguous scope, overlap, missing access,
   unmet prerequisites, conflicting paths or a privacy risk. Record the reason,
   evidence and smallest decision needed. Continue only safe independent checks.
   Return changed scope or criteria to Draft for fresh approval. Recheck readiness
   before resuming. Never edit an extra file to clear a blocker.
4. **In progress → Review.** Run the planned checks and applicable repository
   regressions. Record exact commands, environment, actual outcomes and skips.
   On failure retain reproduction steps, fix in scope and rerun affected checks.
   Unresolved failures or unavailable required checks mean Blocked. Never weaken
   a check. Inspect the full diff and untracked files, map evidence to every
   criterion and hand over the exact changes. Stop writing during review.
5. **Review → In progress or Awaiting integration.** A different reviewer checks
   scope, correctness, privacy and evidence read-only. Report severity, location,
   impact and reproduction steps or explicitly report no blocking findings.
   Return fixes to the writer for verification and fresh review. Escalate scope
   conflicts as Blocked. Only a recorded independent pass on the current changes
   permits Awaiting integration. Changed content invalidates that pass.
6. **Awaiting integration → Done, deferred or returned.** The developer decides
   whether to integrate, defer or request changes. Record the reason. Deferred work
   must be revalidated before integration. Return changes to the writer or Draft
   as appropriate. Mark Done only after the developer confirms integration and
   records the resulting revision. No status authorizes automatic merge or deployment.

## Illustrative example only — unapproved Draft

**EXAMPLE-01 v1** would add one test in `tests/studio/glb.test.mjs` to check
triangle index order. Prohibit edits to `src/**`, `tools/**`, `.github/**` and
every other file. Use the existing in-memory triangle helper and a synthetic
`Uint16Array`. No external assets, disk fixtures or dependencies are needed.

- **AC1** — Decode the exported index accessor and assert that input `[2, 0, 1]`
  retains that exact order. Inspect the assertion and run
  `node --test tests/studio/glb.test.mjs`.
- **AC2** — Confirm only the permitted test was added and the full Node 24
  Studio command in the repository guide passes. Inspect the diff and status.
  A weak assertion that checks only the index count would miss reordering.

### Manual walkthrough (hypothetical)

- **Ready case.** Suppose the writer records a base commit, verifies the triangle
  and accessor helpers there, confirms Node 24 and finds no overlapping edits.
  With no ticket dependencies and explicit developer approval of v1, the ticket
  could move to Ready. Without approval it stays Draft.
- **Blocked case.** Suppose AC1 fails and the proposed fix needs
  `src/studio/glb.js`. Record expected and actual order and the failing command.
  Stop before editing the writer module. Request a separate fix ticket or revised
  scope and approval. Keep the assertion intact.
- **Review case.** Suppose both checks pass and the diff adds only the test.
  Hand over the diff and results. A reviewer who finds a count-only assertion
  returns it for correction despite green tests. After correction, reruns and
  independent acceptance, the developer decides whether to integrate.

These cases grant no approval and record no implementation or test results.
