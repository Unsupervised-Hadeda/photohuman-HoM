# DEV-AUTO-006 verification and handover

Use Node 24 and Git from the developer-designated PhotoHuman checkout root.
Follow the [ticket contract](DEV-AUTO-TICKETS.md) and
[manual verification guide](DEV-AUTO-VERIFICATION.md). Confirm the checkout
path, approved base, single writer and exact scope before running. Review the
code being executed first. Use a trusted checkout with no private inputs.

## Run

For the original DEV-AUTO-006 snapshot, use this command.

```sh
node tools/dev-auto/verify.mjs --base ef624f24cbe4be67d1dd027b7c40cdf94459c215 --allow tools/dev-auto/verify.mjs --allow tests/dev-auto/verify.test.mjs --allow docs/DEV-AUTO-VERIFY.md
```

Supply one ancestor commit ID (7–40 hex digits, preferably the full SHA)
and repeat `--allow` for each approved repository-relative file. Omitting
all allowances requires a clean comparison. Paths use exact spelling and
forward slashes. This first version accepts only simple ASCII source and
Markdown paths under `docs/`, `src/`, `tests/` and `tools/`, plus `AGENTS.md`,
`README.md` and `.github/copilot-instructions.md`. No globs, commands or
arbitrary test arguments are accepted.

## Reading the report

The CLI emits one JSON object on stdout. Attach it to the manual handover
with the ticket, approved scope, invocation, snapshot hashes and review status.
Raw test logs, Git errors, unexpected filenames and absolute paths are omitted.

| Exit | Status | Action |
| --- | --- | --- |
| 0 | pass | Inspect the diff, new files and test counts, then request independent review. |
| 1 | fail | Investigate scope, whitespace or Studio results. Keep the original scope intact. |
| 2 | blocked | Resolve the prerequisite reported by `reason` before retrying. |

- `version` identifies the schema. `base` and `head` are full commit IDs when available.
- `changes` separates net committed changes, index versus HEAD, working tree
  versus index and nonignored untracked files. A path can occur in multiple
  groups. A rename includes both endpoints. `outOfScope` counts distinct
  unexpected paths. Stop and inspect status locally if it is nonzero.
- `whitespace` lists failing groups and approved paths. For each layer the
  verifier compares temporary before and after snapshots outside the checkout.
  Missing sides count as empty. Git checks added lines for trailing spaces
  or tabs, spaces before indentation tabs and new blank lines at end of file.
  The comparison uses fixed rules with isolated Git configuration and
  attributes. CRLF becomes LF only in the comparison copies. Invalid UTF-8
  and NUL bytes block the check. Original bytes remain unchanged.
- `studio` is null without a complete result. Otherwise it includes the child
  exit code and TAP counts. Missing, empty or whitespace-only test files block
  execution. Zero total tests, failures, skips, cancellations and TODOs prevent
  a pass. Node can count a nonempty file with no registered tests as passing.
  Review test contents and check the expected count for the ticket manually.
- `reason` is null on success. A blocked run identifies the phase
  (`arguments`, `repository`, `base`, `inventory`, `whitespace-check` or
  `studio-unavailable`). Later fields may be absent. Check the exact HTTPS
  origin, ancestor relationship, conflicts, input availability, temporary
  directory and Node version as applicable. Use the manual guide for local
  diagnostics without publishing private output.

## Execution boundary

The verifier checks the project's HTTPS origin and root. An origin string
alone cannot authenticate a checkout. The comparison includes pre-existing
changes and excludes ignored untracked files. Use an ordinary full checkout
without concurrent writers. Unmerged entries, assume-unchanged and skip-worktree
flags block inventory even outside the approved paths. Recheck after any edit.

After scope and whitespace pass, the verifier copies the three Studio tests
from the [workflow](../.github/workflows/studio-tests.yml), the GLB writer
and both GLB utilities into a temporary directory outside the checkout.
It runs the fixed Node test list with the TAP reporter, then removes that
directory. Each direct child has a 60-second timeout and 8 MiB output limit.
Update the fixed list if the workflow or source dependencies change.

The copy avoids running tests in the checkout. Tests and Git still execute
with local user permissions. Use separate filesystem and network controls
for untrusted code. The utility cannot enforce process isolation, approve
scope, prove that tests are sufficient or authorise integration.

## Check the verifier itself

```sh
node --check tools/dev-auto/verify.mjs
node --check tests/dev-auto/verify.test.mjs
node --test tests/dev-auto/verify.test.mjs
```

These focused tests use disposable synthetic Git repositories. Run them
separately from the Studio regression suite.
