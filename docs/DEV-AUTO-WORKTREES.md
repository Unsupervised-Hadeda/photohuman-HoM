# DEV-AUTO-007 worktree lifecycle laboratory

This document describes the synthetic worktree laboratory added by
DEV-AUTO-007. It follows the [repository guide](../AGENTS.md), the
[manual ticket contract](DEV-AUTO-TICKETS.md) and the
[manual verification guide](DEV-AUTO-VERIFICATION.md). It is a narrow,
deterministic laboratory for evidence, not a production worktree manager.
See [DEV-AUTO-VERIFY.md](DEV-AUTO-VERIFY.md) for the separate DEV-AUTO-006
verification utility.

## Purpose and execution boundaries

The laboratory proves that a future worktree manager can create, inspect,
rediscover and safely remove isolated Git worktrees without disturbing a
primary checkout. It runs real Git commands against disposable synthetic
repositories.

The authoritative PhotoHuman checkout may only gain the three DEV-AUTO-007
files. All Git mutations made by the utility or its tests occur inside a
fresh temporary lab root created by the current run:

- Before allocation, the canonical temporary parent is validated as a real
  directory and rejected if it equals or lies inside the authoritative
  checkout. The post-creation root is validated again as a direct child with
  the `photohuman worktree lab-` prefix.
- The canonical lab root cannot equal or overlap the authoritative checkout
  and cannot contain it. No directory is created before the temporary-parent
  check succeeds.
- The lab contains only synthetic text files: `.gitignore`, `tracked.txt`
  and `notes.txt`. No real project files, character assets, photographs,
  generated GLBs, Blender files, private runs or credentials are copied or
  processed.
- The CLI accepts no repository path, cleanup destination, shell command or
  other argument. Any argument is refused with exit code `2`.
- Workspace creation and cleanup recheck the synthetic primary repository
  before Git adds or removes a worktree. Inspection also verifies the linked
  worktree's effective identity before reading its status or index. Cleanup
  repeats the linked check immediately before removal.

Git worktrees share the repository's object database and common Git
metadata. A linked worktree has its own working tree, `HEAD`, index and
per-worktree metadata, but branches, objects, hooks/configuration and the
common Git directory remain shared with the primary repository. Worktree
separation is therefore working-tree separation only. It is not a filesystem
security boundary, does not prevent a process from reading unrelated files
and does not guarantee privacy when hosted AI providers or other external
services are involved. The laboratory makes no such claim. Use operating
system permissions, filesystem isolation and network controls for those
properties.

## Supported commands

Run from the repository root with Node 24 and the existing Git installation.
There are no package dependencies, build steps or network requests.

```sh
node --check tools/dev-auto/worktree-lab.mjs
node --check tests/dev-auto/worktree-lab.test.mjs
node --test tests/dev-auto/worktree-lab.test.mjs
node tools/dev-auto/worktree-lab.mjs
```

The demonstration prints one compact JSON object on stdout and nothing on
stderr in normal operation. It does not accept `--help`; options and paths
are deliberately unsupported. The test file also runs actual disposable
repositories and linked worktrees. Run the existing DEV-AUTO-006 regression
tests separately:

```sh
node --test tests/dev-auto/verify.test.mjs
```

## Synthetic fixture architecture

Each lab root contains:

- `.worktree-lab.json`, a small manifest with schema version, an ownership
  token generated for that lab and the recorded base commit.
- `.worktree-lab-owner`, containing the same ownership token and written
  immediately after root allocation so partially initialised fixtures can
  still be accounted for and safely disposed.
- `empty-template/`, used as an empty `git init` template so no sample hooks
  or other template files are installed.
- `hooks/`, an empty hooks directory passed through `core.hooksPath` so
  inherited hooks cannot run.
- `worktrees/`, the only directory in which the laboratory creates ticket
  worktrees.
- `primary/`, a synthetic Git repository initialized on branch `main` with
  one synthetic base commit and repository-local identity.

Git is invoked through argument arrays without shell interpolation. Child
processes use a filtered environment: inherited `GIT_*` variables are
removed, then `GIT_CONFIG_NOSYSTEM`, absent `GIT_CONFIG_GLOBAL` and
`GIT_CONFIG_SYSTEM` files inside the lab, `GIT_ATTR_NOSYSTEM`, an absent
`XDG_CONFIG_HOME` path inside the lab, `GIT_TERMINAL_PROMPT=0` and ceiling
directories prevent inherited user, system, hook or discovery behaviour from
redirecting synthetic operations. Every Git invocation also passes explicit
`core.attributesFile`, `core.excludesFile`, `core.hooksPath`,
`core.autocrlf=false`, `core.fsmonitor=false` and `commit.gpgSign=false`
settings pointing at controlled locations inside the lab. Synthetic
repository-local configuration records the same safe identity and path
settings. Commands have a 60-second timeout and an 8 MiB output limit.

Ticket identifiers are limited to `[A-Za-z0-9][A-Za-z0-9-]{0,31}`. The
ticket branch is `ticket/<ticket>` and the expected linked worktree path is
`worktrees/<ticket>`. This rejects separators and traversal at the input
boundary rather than sanitising a path.

## Lifecycle operations

The demonstration and focused tests use these operations:

- **Create workspace.** Validate the lab ownership token and effective
  repository identity, resolve the requested full commit ID and require it to
  equal the exact recorded manifest base before inspecting collisions or
  creating anything. A different existing commit is refused as
  `base-mismatch`; malformed, missing or non-commit objects are
  `base-invalid`. Inspect actual `git worktree list --porcelain -z`
  registrations, check branch and directory collisions, revalidate the
  effective repository, then run `git worktree add -b ticket/<ticket> <path>
  <recorded-base>`. The result is verified for ownership, registration,
  branch, revision, reliable index state and a clean initial state. A failed
  Git command is reported as uncertain state and is not cleaned up
  automatically.
- **Inspect workspace.** Read `git worktree list --porcelain -z` from the
  synthetic primary repository and require a single consistent registration:
  one record for the expected path, at most one record for the expected
  branch, and no conflict between expected-branch and path records. Ownership
  requires a direct, link-free child of the lab `worktrees/` directory, a
  regular workspace `.git` file pointing into the intended repository
  metadata, a matching reverse `gitdir` backlink from that metadata to the
  workspace `.git` file, and a `commondir` that resolves to the expected
  common Git directory. From the linked directory, Git's `--show-toplevel`,
  `--absolute-git-dir` and `--git-common-dir` must identify the physical
  workspace, its verified registration directory and the primary `.git`
  directory respectively. A per-worktree `core.worktree` pointing at the
  clean primary can hide ignored work. Such a mismatch returns
  `repository-mismatch` with no trusted changes or index result.
  Registration branch and `HEAD` must agree with
  workspace status and the referenced branch tip; inconsistent or ambiguous
  metadata is refused as `registration-mismatch`.
- **Index reliability.** Before reporting changes, inspect
  `git ls-files -v -z` and require every tracked index entry to carry the
  normal `H` status with a non-empty index. Lowercase assume-unchanged flags,
  `S` skip-worktree entries, unmerged entries or other unexpected tags make
  the index unreliable: `indexReliable` is `false`, `changes` is `null`,
  reason is `index-uncertain`, and cleanup is refused. State otherwise comes
  from `git status --porcelain=v2 --branch -z --untracked-files=all
  --ignored=matching`, giving the attached branch, revision, conflicts,
  staged, unstaged, untracked and ignored paths without parsing
  human-oriented output.
- **Discover workspace.** Open the lab again from its root on disk, verifying
  the location, manifest, ownership marker, effective repository and recorded
  base, then inspect the known synthetic ticket identity. It uses no
  in-memory workspace registry from the original lifecycle and exposes
  registration/index uncertainty instead of reporting a clean workspace.
- **Cleanup workspace.** Revalidate effective repository identity, registration
  consistency, index reliability and all eligibility rules below at operation
  time, recheck effective repository identity immediately before mutation,
  and when every check passes run ordinary `git worktree remove <path>`
  without `--force`. The synthetic ticket branch ref is retained; cleanup
  does not force-delete branches. Broad pruning, forced worktree removal,
  reset, stash and clean are not used as lifecycle recovery mechanisms.
- **Dispose lab.** Fixture teardown is separate from workspace cleanup.
  Validate the fresh lab root location and ownership files, walk every entry
  with `lstat` and reject links, junctions or special files, then recursively
  remove only that validated temporary root. Each demonstration tracks its
  own roots from allocation until confirmed removal.

## Demonstration scenarios and report

The scenarios map to stable report identifiers:

| Identifier | Evidence |
| --- | --- |
| `A-isolated-workspace` | A ticket worktree is created from the recorded base, has the expected branch and revision, is registered with the intended synthetic repository and does not alter the primary working tree or `HEAD`. |
| `B-developer-work-preservation` | Staged, unstaged and untracked primary work is captured byte-for-byte, a ticket worktree is created and exercised, and the primary `HEAD`, branch, index state, files and status remain intact. The ticket starts clean from base and does not inherit uncommitted primary work. |
| `C-collision-refusal` | Existing branch, existing directory with sentinel content, existing registration, invalid base (zero, malformed or non-commit object) and invalid ticket traversal are refused without mutation. |
| `D-interrupted-recovery` | Unfinished staged, unstaged and untracked work is rediscovered after reopening the lab from disk using the ticket identity, with branch, revision and changes reported and contents preserved. |
| `E-controlled-cleanup` | Unsafe cleanup is refused and safe cleanup succeeds. |
| `F-failure-containment` | Missing worktree directory, invalid base, incomplete creation and a real failed Git operation stop safely without affecting an unrelated workspace. |

The stdout report is compact and deterministic. It contains only schema
version, status, reason, stable scenario outcomes and summary flags:

```json
{
  "version": 1,
  "status": "pass",
  "reason": null,
  "scenarios": {
    "A-isolated-workspace": "pass",
    "B-developer-work-preservation": "pass",
    "C-collision-refusal": "pass",
    "D-interrupted-recovery": "pass",
    "E-controlled-cleanup": "pass",
    "F-failure-containment": "pass"
  },
  "isolation": true,
  "developerWorkPreserved": true,
  "collisionRefusal": true,
  "interruptedRecovery": true,
  "unsafeCleanupRefused": true,
  "safeCleanup": true,
  "fixtureTeardown": true
}
```

Temporary paths, timestamps, user identifiers, raw Git errors and commit
hashes are omitted. Scenario outcomes are `pass`, `fail` or `blocked`. The
summary flags are booleans and are `false` unless the corresponding safety
evidence was verified.

## Interrupted-work recovery

Scenario D demonstrates the distinction between rediscovery and resumption.
It creates a ticket worktree, leaves modified tracked content, staged changes
and untracked content, then calls discovery with only the lab root and the
known synthetic ticket identity. Discovery reopens the lab from disk and
reads Git registration and status metadata. It reports:

- the matching workspace registration, bidirectional metadata ownership and
  effective repository identity;
- its branch and revision;
- staged, unstaged, untracked, ignored and conflicted paths when available;
- whether the index is reliable and the directory exists and is positively
  owned.

Hidden index flags and unmerged entries produce `index-uncertain` with
`indexReliable: false` and `changes: null`. Discovery can still identify
the branch and revision, but it withholds all path lists, including
conflicted paths. A failed Git status or index command instead returns
`git-failed`. Neither outcome establishes a clean workspace.

Discovery is read-only. It does not start an AI agent, restart an
implementation, create commits, reset files, remove the worktree or prune its
registration. Rediscovering interrupted work only produces evidence of what
exists. Deciding whether to resume execution, ask a developer, integrate or
discard work belongs to a separate authorised workflow that this laboratory
does not implement.

## Cleanup eligibility rules

Cleanup is permitted only when all of the following are true:

1. The lab itself passes canonical location, manifest, ownership token and
   effective repository validation at operation time.
2. The workspace is an existing, link-free direct child of the current lab's
   `worktrees/` directory, its `.git` metadata belongs to the current
   synthetic repository, its registration and reverse backlink agree, and
   its exact path is registered once. Git's effective linked root,
   administration directory and common directory match those identities.
3. The worktree is attached to `ticket/<ticket>`, not detached or switched to
   another branch, and the branch ref equals the worktree `HEAD` and
   registration `HEAD`.
4. The index is reliable: no assume-unchanged or skip-worktree flags,
   unmerged entries or other uncertain index states. Unreliable states are
   refused as `index-uncertain` even when ordinary status looks clean.
5. There are no conflicted, staged, unstaged, untracked or ignored paths.
   Ignored files are checked separately because a clean ordinary status can
   hide potentially valuable content.
6. The recorded base is an ancestor of the worktree `HEAD`, rejecting an
   unrelated revision jump.
7. The worktree `HEAD` is reachable from primary `main`. A clean working tree
   is insufficient: completed commits that are not integrated into `main`
   are preserved and cause refusal.
8. Immediately before removal, the primary identity and linked ownership,
   backlinks and effective directories still agree. Ordinary
   `git worktree remove` must succeed without force and a follow-up
   inspection must confirm the directory and registration are gone.

Failures return `ok: false` with a stable reason. Current reasons include
`invalid-ticket`, `ownership`, `repository-mismatch`, `registration-mismatch`,
`workspace-unavailable`, `branch-mismatch`, `index-uncertain`, `conflicts`,
`staged-changes`, `unstaged-changes`, `untracked-files`, `ignored-files`,
`revision-mismatch`, `unintegrated-commits`, `base-invalid`, `base-mismatch`,
`git-failed` and `verification-failed`.

- A preflight refusal stops before `git worktree add` or `git worktree remove`.
  This includes a `git-failed` result from an inspection command.
- If `git worktree add` or `git worktree remove` fails, the result is
  `git-failed` with `uncertain: true`. Git may have made partial changes.
- If Git succeeds but the resulting state cannot be confirmed, the result
  is `verification-failed` with `uncertain: true`. In either uncertain case,
  inspect the workspace, refs and registration before deciding how to
  proceed. The lab does not roll back or guarantee preservation after an
  attempted mutation.

## Fixture teardown and failure handling

Fixture disposal is not a recovery mechanism. It runs after assertions in
`finally`-style paths and only for a root whose resolved location, manifest
and ownership token still match the current run. It refuses to recurse when
the root or any descendant is a symbolic link, junction or unsupported file
type, or when ownership files were changed. A failed preflight leaves the
directory in place. A filesystem error during recursive removal can leave
a partially removed fixture. Both cases count as teardown failures.
Normal fixture disposal removes the fresh root,
including synthetic repositories and any intentionally preserved synthetic
refusals, only after scenario assertions have completed.

Each demonstration has a separate active-root set. Independently opened
fixtures and other runs do not affect its result. If setup fails after
allocation, the utility attempts partial-root cleanup using the root's
location, early ownership marker and link-free tree checks. If removal
cannot be confirmed, the setup error carries `teardownFailed: true`. The
demonstration computes `fixtureTeardown` only when all explicit disposals
succeeded and the active-root set is empty; a failed setup cleanup therefore
produces `fixtureTeardown: false` and a failure status, never a false
successful teardown report. Probe setup failure reports
`lab-setup-teardown-failed` when cleanup could not be established.

`runDemo()` and `createLab()` reject arguments. Scenarios use only internally
allocated labs. Tests temporarily simulate filesystem failures in the test
process and restore the affected Node functions afterward. No caller can
supply a scenario factory, allocation callback or CLI filesystem target.

Failed probe disposal blocks execution with `teardown-unavailable` (exit 2).
Failed scenario disposal fails the demonstration (exit 1). Both report
`fixtureTeardown: false`. The tests also assert teardown succeeds for every
normal fixture. A retained temporary directory because of a deliberate
teardown refusal is a documented limitation of that failure path, not a
silent cleanup.

Representative failure conditions are contained by returning a refusal or
failure result without repair loops. A missing registered directory remains
registered and is not pruned. A partial directory, redirected metadata
fixture or foreign worktree is not deleted. A failed Git add leaves any
uncertain state and reports `git-failed`. Negative Git inspection results
distinguish expected absence (`show-ref` exit `1` or an empty resolved commit)
from unexpected command failure: any other exit status or spawn error is
reported as `git-failed`, never as branch absence or successful verification.
No recovery operation prunes or edits unrelated worktrees.

## Exit codes

| Exit | Status | Meaning |
| --- | --- | --- |
| `0` | `pass` | Every required scenario and fixture teardown passed. |
| `1` | `fail` | At least one required safety assertion or teardown check failed. |
| `2` | `blocked` | Execution could not establish prerequisites, for example unsupported arguments, wrong Node major version, unavailable Git/temporary directory or unexpected setup error. |

A blocked or failed run never reports overall success. `reason` is `null` on
pass, a stable failure reason on `fail` such as `assertion-failed`,
`fixture-teardown-failed` or `assertion-and-teardown-failed`, or a
prerequisite reason such as `arguments`, `node-version`, `lab-setup`,
`lab-setup-teardown-failed`, `teardown-unavailable` or `unexpected` on
`blocked`.

## Windows-specific considerations

The utility is designed for Windows as well as Node's other supported
platforms:

- All Git invocations use argument arrays and `spawnSync` without a shell, so
  the lab prefix and temporary paths containing spaces are handled literally.
- Each synthetic repository uses local `core.autocrlf=false`; tests compare
  bytes and do not rely on line-ending conversion.
- Temporary root and path identity checks use canonical `realpathSync`
  values, case-insensitive comparison on Windows, `path.relative` containment
  and single-component name checks rather than raw string or prefix
  comparisons.
- Directory junctions and symbolic links are detected with `lstat` before
  workspace inspection and fixture teardown. A junction inside a lab root
  prevents recursive teardown. Positive junction-refusal evidence requires
  an environment where directory junction creation is permitted; the focused
  test attempts a disposable junction under the temporary directory without
  elevation and explicitly reports a skipped capability (not a pass) if the
  platform refuses junction creation. All other teardown checks still run.
- Git's read-only object files can be briefly busy on Windows; teardown uses
  retries for temporary removal errors and reports failure instead of
  pretending success.
- Git for Windows process startup is relatively expensive. The demonstration
  and tests are deterministic but may take several seconds locally.

## Remaining limitations and prerequisites for a production manager

Limitations of this laboratory:

- It is not production-ready and provides no credentials, database, daemon,
  service, scheduler or AI orchestration.
- It accepts only internally generated temporary lab roots and synthetic
  tickets. It has no public option for arbitrary repository paths, cleanup
  destinations or commands. Effective metadata validation protects the
  synthetic lab boundary; it is not a production allowlist or authentication
  system for arbitrary real repositories.
- It has no lock protocol against concurrent writers or multiple laboratory
  processes sharing a lab root, and it cannot prevent another local process
  racing metadata or files between validation and a Git command.
- It does not delete ticket branches, resolve merge conflicts, repair broken
  metadata, recover missing directories automatically or resume agents.
- It does not sandbox child processes, restrict network access, enforce
  filesystem permissions or protect data from hosted services. Controlled
  Git configuration, attributes, excludes, hooks and templates isolate
  demonstrated synthetic behavior only and are not a general untrusted-code
  boundary or a guarantee about the host Git binary or operating system.
- Reports intentionally omit hashes and paths; local developers must inspect
  Git and filesystem state for detailed forensics.
- Reopening a lab verifies a local ownership token, not a cryptographic
  identity or malicious local tampering by a process with the same user
  permissions.
- If teardown refuses an unsafe or tampered fixture root, or partial setup
  cleanup cannot be established, that temporary directory remains for manual
  investigation and is counted as a teardown failure rather than silently
  discarded.

Before building a production worktree manager, add at least: explicit
repository and workspace-root allowlists with canonical path policy; per-
workspace ownership manifests and an atomic registry; concurrency locking;
validated base and branch policy; integration checks before any cleanup of
ticket commits; explicit retention and branch-deletion policy; audit events
without secrets; crash and signal recovery journals; bounded Git execution;
and operating-system-level filesystem and network isolation for any hosted
or untrusted AI worker. No production readiness should be inferred from this
laboratory.
