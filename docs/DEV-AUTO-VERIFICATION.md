# Manual verification and handover

Use the [repository guide](../AGENTS.md) and the approved ticket under the
[manual ticket contract](DEV-AUTO-TICKETS.md). Before editing, confirm the checkout, single
writer, allowed paths and dependency evidence. Record branch, full base SHA,
initial status and any authorized uncommitted inputs with their SHA-256 hashes.
For each acceptance criterion (AC), choose a check, safe input and observable
expected result in advance. Apply all relevant rows below.

## Checks from the repository root

Record OS, shell, `git --version` and, for Node checks, `node --version`.
Use Node 24 with built-ins for Studio. No install or build is required.
Use deterministic synthetic fixtures in memory or temporary files with cleanup.
Keep private inputs, generated character assets and identifying details out of
checks and evidence. Do not dispatch workflows or publish artifacts.

| Change or criterion | Steps and expected evidence |
| --- | --- |
| All changes | Repeat the Git checks below. Account for every changed path against the baseline and ticket. Inspect the actual changes, including new files. |
| Documentation | Resolve relative links from the document, check heading targets and compare commands with the cited sources. Walk through examples against the criteria. Record any command that was only inspected. |
| Studio export, GLB tools or tests | Check changed modules, run the focused regression and full Studio suite below. Confirm the assertion exercises the required behavior. For fixes capture before and after results where feasible. |
| CLI behavior | Check stdout, stderr and exit code against [statistics](GLB-STATS.md) or [morph audit](GLB-MORPH-AUDIT.md). For deterministic JSON compare repeated runs on identical synthetic bytes. |
| Browser behavior | Check changed scripts. With a safe serving root, Python 3 and a WebGL2 browser, adapt the [README](../README.md) with `python3 -m http.server 8080 --bind 127.0.0.1`. Open `http://127.0.0.1:8080/`, reproduce the ticket steps, record browser/version, visible result and console errors, then stop the server. Never serve a tree containing private files. |

### Scope and whitespace

```sh
git rev-parse HEAD
git status --short --branch -uall
git diff --stat
git diff --cached --stat
git diff --check
git diff --cached --check
```

Expect the agreed base, only authorized differences from initial status and
no new whitespace diagnostics. Inspect `git diff` and `git diff --cached` for
in-scope paths. Neither includes untracked files. Read each new ticket file
and check it separately, substituting its path in this example.

```sh
git -c core.autocrlf=false diff --no-index --check -- /dev/null docs/DEV-AUTO-VERIFICATION.md
```

The command disables line-ending conversion for this comparison only.
For a new nonempty file, exit 1 with no diagnostics indicates a difference
from the empty input. Investigate whitespace diagnostics or command errors.
In PowerShell use `Get-FileHash -Algorithm SHA256 -LiteralPath docs/DEV-AUTO-VERIFICATION.md`
to identify the exact bytes for review. Substitute each relevant file.

### Syntax, regression and CLI checks

Substitute each changed path of the same type. The first line uses POSIX shell
redirection as in [Pages](../.github/workflows/pages.yml). In Windows PowerShell use
`cmd.exe /d /c "node --check --input-type=module < src/studio/glb.js"`.
Expect exit 0 and no syntax errors. Syntax alone cannot verify behavior.

```sh
node --check --input-type=module < src/studio/glb.js
node --check tools/glb-stats.mjs
node --check tools/glb-morph-audit.mjs
node --check tests/studio/glb.test.mjs
```

Run the relevant test file first (writer shown), then the exact
[Studio workflow](../.github/workflows/studio-tests.yml) command. Expect exit 0,
zero failures and all required cases executed. Record counts including skips.
Local results do not establish a hosted Ubuntu CI result.

```sh
node --test tests/studio/glb.test.mjs
node --test tests/studio/glb.test.mjs tests/studio/glb-stats.test.mjs tests/studio/glb-morph-audit.test.mjs
```

For missing-argument criteria, run `node tools/glb-stats.mjs` and
`node tools/glb-morph-audit.mjs` separately. Each should print usage to stderr
and exit 2. Capture the exit code immediately with `$LASTEXITCODE` in PowerShell
or `$?` in a POSIX shell.

## Record outcomes and hand over

Use **Pass** for observed agreement, **Fail** for a mismatch, **Skip** for a
deliberate omission with reason, and **Unavailable** for a missing prerequisite
or access restriction. Distinguish observed results from prior reports. For a
failure retain sanitized diagnostics, reproduction steps and the original result.
Fix only within scope and rerun affected checks. Never relax assertions or
silently replace required checks. Any unresolved required check or scope conflict
means **Blocked**. Stop affected work and state the decision or access needed.

Copy this record into the ticket. Repeat the AC line for each check.

```text
Ticket/revision, status, writer, date, branch, base SHA, environment:
Initial changes and dependency evidence, final staged/unstaged/untracked paths:
Exact diff and new file contents or accessible snapshot with hashes:
AC ID | source and input | command/steps | expected | actual, exit/counts | outcome:
Failures, reruns, risks, gaps, blockers and decisions needed:
Independent reviewer, date, reviewed snapshot, findings and verdict:
Developer decision, date, rationale and integrated revision if applicable:
```

When required checks pass, stop writing and request **Review**. A separate
read-only reviewer checks scope, privacy, correctness and evidence against the
exact snapshot. Record severity, location, impact and reproduction or an explicit
pass. Changes require fresh verification and review. Only the developer decides
to integrate, defer or return the work. Mark Done only after confirmed integration.

## Hypothetical example only

Suppose a proposed ticket allowed only `tests/studio/glb-stats.test.mjs` and
Node 24 was unavailable. No edits or runs are assumed.

- **AC1 — missing input.** Plan `node tools/glb-stats.mjs`. Expect usage on
  stderr and exit 2. Actual result unavailable, no exit code.
- **AC2 — regression safety.** Plan the full Studio command above. Expect no
  failures or required skips. Unavailable for the same reason, no counts.
- **Handover — Blocked.** Request an approved Node 24 environment and run
  both checks there. Review and integration remain pending.
