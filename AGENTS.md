# PhotoHuman operating guide

This public fork extends the upstream PhotoHuman browser app with local Studio
export and inspection tools. House of Misrule visual research (VTR) evaluates
the results. Research proposals are evidence for decisions, not approved work.

## Before editing

1. Verify the developer-designated checkout with `git rev-parse --show-toplevel`
   and `git remote get-url origin`. Expect `Unsupervised-Hadeda/photohuman-HoM`.
   Stop on a mismatch. Never substitute a copy or change remotes to make them match.
2. Record `git status --short --branch`, `git rev-parse HEAD`, `git diff --stat`
   and `git diff --cached --stat`. Check untracked paths and inspect relevant
   staged and unstaged changes. Preserve existing work. Pause on overlap or
   unexpected changes. Never reset, clean, stash or discard user work.
3. Read applicable session and directory instructions and the developer-approved
   ticket. Confirm one writer, one ticket, satisfied prerequisites, acceptance
   criteria, allowed file paths, exclusions and verification commands. A branch,
   TODO or past report alone grants no authority to edit.
4. Change only listed files. Leave unrelated formatting, generated files,
   dependencies, tooling, credentials and infrastructure alone. If instructions
   conflict, scope is missing or another file is needed, explain the blocker
   and request a decision before the affected work. Continue independent checks.

## Public repository and local data

Personal references, photos, model inputs, generated assets (including GLBs
and Blender files), private runs and unrelated repositories are restricted.
Do not open or process them without specific permission. Keep authorized
private character processing local and outside served directories. Never send
private data to a hosted model, CI or external service, or include it in Git,
fixtures, logs, screenshots or handovers. Use repository-relative paths and
redact identifiers, credentials and workstation details.

`research/vtr/generated/` is ignored but can still be served by a local server.
Neither `.gitignore` nor agent prompts are filesystem security boundaries.
Use filesystem permissions or an isolated workspace to enforce access limits.

## Where to work

- `index.html`, `css/` and `src/` form the WebGL2 app. Follow existing plain
  JavaScript module conventions. See [design](docs/DESIGN.md) and
  [photo processing](docs/PHOTO.md).
- `src/studio/` prepares meshes, bakes textures and writes GLBs.
  `tests/studio/` covers the writer and command-line tools.
- `tools/` includes offline asset preparation and standalone Node utilities.
  Preserve `assets/` and `vendor/` byte for byte. See [credits](docs/CREDITS.md).
- `research/vtr/evidence/` records experiments. Consult relevant reports only.
  Reproduction scripts may require restricted inputs.

## Verification

Run from the root. The static app has no build step. For browser changes use
the [README](README.md) local HTTP procedure in a safe workspace, bind to
loopback and report the behavior checked. Do not install software as part of
verification. Studio checks use Node 24 and built-ins without package setup.

For Studio, GLB utility or associated test changes, run the full regression
command from `.github/workflows/studio-tests.yml` plus ticket-specific checks.

```sh
node --test tests/studio/glb.test.mjs tests/studio/glb-stats.test.mjs tests/studio/glb-morph-audit.test.mjs
```

Check changed modules individually. The first example uses the Pages workflow's
module syntax check in a POSIX shell. Substitute the changed source path.

```sh
node --check --input-type=module < src/studio/glb.js
node --check tools/glb-stats.mjs
node --check tools/glb-morph-audit.mjs
```

Cover behavior changes with focused deterministic regressions. For fixes,
demonstrate failure before and success after where possible. Use synthetic
data in memory or isolated temporary files with cleanup. Avoid network access
and machine-specific inputs. For optional CLI checks substitute approved
synthetic files in these examples.

```sh
node tools/glb-stats.mjs sample.glb --json
node tools/glb-morph-audit.mjs sample.glb --compare variant.glb --json
```

See [statistics](docs/GLB-STATS.md) and [morph audit](docs/GLB-MORPH-AUDIT.md)
for interpretation. On failure, preserve reproduction steps, fix only in scope
and rerun affected checks. Report unresolved failures or skipped checks explicitly.
Never weaken a check to obtain a pass.

## Code Review Rules

- Inspect the final status, staged and unstaged diffs and new files. Run
  `git diff --check` and `git diff --cached --check`. Check new files separately.
- Hand over the ticket, base revision, changed paths, acceptance evidence,
  exact commands and results, gaps, risks, open decisions and review status.
- Before integration, a separate read-only reviewer checks the exact changes
  against scope, correctness, privacy and regression evidence. Report severity,
  file and line, impact and reproduction steps. The writer fixes findings,
  reruns checks and returns the updated diff for review. Mark missing review pending.
- Stop for developer review. Leave staging, commits, pushes, pull requests and
  integration to the developer unless explicitly authorized. Never auto-merge
  or auto-deploy. Do not change Actions or Pages settings, dispatch workflows
  or publish artifacts without explicit approval. `.github/workflows/pages.yml`
  includes deployment on main. Check live settings before any release decision.
