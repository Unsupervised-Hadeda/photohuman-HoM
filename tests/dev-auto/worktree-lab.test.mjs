import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs, {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  cleanupWorkspace,
  createLab,
  createWorkspace,
  discoverWorkspace,
  disposeLab,
  inspectWorkspace,
  openLab,
  runDemo,
  runGit
} from '../../tools/dev-auto/worktree-lab.mjs'

const cli = fileURLToPath(new URL('../../tools/dev-auto/worktree-lab.mjs', import.meta.url))
const repository = fileURLToPath(new URL('../..', import.meta.url))

function comparable(path) {
  let value = resolve(path)
  try {
    value = realpathSync(value)
  } catch {
    // Missing paths are compared lexically after resolving the input.
  }
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function samePath(left, right) {
  return comparable(left) === comparable(right)
}

function track(t, lab) {
  t.after(() => {
    if (!lstatSync(lab.root, { throwIfNoEntry: false })) return
    const result = disposeLab(lab)
    assert.equal(result.ok, true, 'synthetic lab teardown must succeed')
    assert.equal(lstatSync(lab.root, { throwIfNoEntry: false }), undefined)
  })
  return lab
}

function gitIn(lab, cwd, ...args) {
  const result = runGit(lab, cwd, args)
  assert.equal(result.error, false)
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

function textIn(lab, cwd, ...args) {
  return gitIn(lab, cwd, ...args).trimEnd()
}

function worktreeListing(lab) {
  return gitIn(lab, lab.repoDir, 'worktree', 'list', '--porcelain', '-z')
}

function branchPresence(lab, ref) {
  const result = runGit(lab, lab.repoDir, ['show-ref', '--verify', '--quiet', ref])
  assert.equal(result.error, false)
  assert.ok(result.status === 0 || result.status === 1, 'show-ref must report present or absent')
  return result.status
}

function assertBranchAbsent(lab, ref) {
  assert.equal(branchPresence(lab, ref), 1)
}

function assertBranchPresent(lab, ref) {
  assert.equal(branchPresence(lab, ref), 0)
}

function fixture(t) {
  const lab = track(t, createLab())
  function git(cwd, ...args) {
    return gitIn(lab, cwd, ...args)
  }
  function text(cwd, ...args) {
    return textIn(lab, cwd, ...args)
  }
  function workspace(ticket) {
    return join(lab.worktreesDir, ticket)
  }
  return { lab, git, text, workspace }
}

function expectRefusal(lab, ticket, workspace, reason, relativeFile, bytes) {
  const branch = 'refs/heads/ticket/' + ticket
  const beforeHead = textIn(lab, workspace, 'rev-parse', 'HEAD')
  const beforeBranch = textIn(lab, lab.repoDir, 'rev-parse', '--verify', branch)
  const beforeRegistrations = worktreeListing(lab)
  const result = cleanupWorkspace(lab, ticket)
  assert.equal(result.ok, false)
  assert.equal(result.reason, reason)
  assert.equal(lstatSync(workspace, { throwIfNoEntry: false })?.isDirectory(), true)
  assert.equal(worktreeListing(lab), beforeRegistrations)
  assert.equal(textIn(lab, lab.repoDir, 'rev-parse', '--verify', branch), beforeBranch)
  assert.equal(textIn(lab, workspace, 'rev-parse', 'HEAD'), beforeHead)
  if (relativeFile) {
    assert.equal(Buffer.compare(readFileSync(join(workspace, relativeFile)), bytes), 0)
  }
}

test('creates an actual isolated worktree from the recorded base without touching primary', t => {
  const { lab, text, workspace } = fixture(t)
  const ticket = 'SYNTH-A'
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), lab.base)
  assert.equal(text(lab.repoDir, 'symbolic-ref', '--short', 'HEAD'), 'main')
  const created = createWorkspace(lab, ticket, lab.base)
  assert.equal(created.ok, true)
  assert.equal(created.branch, 'ticket/' + ticket)
  const info = inspectWorkspace(lab, ticket)
  assert.equal(info.ok, true)
  assert.equal(info.found, true)
  assert.equal(info.registered, true)
  assert.equal(info.exists, true)
  assert.equal(info.owned, true)
  assert.equal(info.branch, 'ticket/' + ticket)
  assert.equal(info.revision, lab.base)
  assert.equal(info.indexReliable, true)
  assert.deepEqual(info.changes, { staged: [], unstaged: [], untracked: [], ignored: [], conflicts: [] })
  const path = workspace(ticket)
  assert.equal(text(path, 'rev-parse', 'HEAD'), lab.base)
  assert.equal(text(path, 'symbolic-ref', '--short', 'HEAD'), 'ticket/' + ticket)
  const commonDir = text(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  assert.equal(samePath(commonDir, join(lab.repoDir, '.git')), true)
  const list = worktreeListing(lab)
  assert.match(list, new RegExp('branch refs/heads/ticket/' + ticket))
  assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + ticket), lab.base)
  writeFileSync(join(path, 'tracked.txt'), 'ticket only\n')
  assert.equal(readFileSync(join(lab.repoDir, 'tracked.txt'), 'utf8'), 'synthetic base\n')
  assert.equal(text(lab.repoDir, 'status', '--porcelain=v1'), '')
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), lab.base)
})

test('preserves staged, unstaged and untracked primary work byte-for-byte', t => {
  const { lab, git, text, workspace } = fixture(t)
  const baseTracked = readFileSync(join(lab.repoDir, 'tracked.txt'))
  const baseNotes = readFileSync(join(lab.repoDir, 'notes.txt'))
  writeFileSync(join(lab.repoDir, 'notes.txt'), 'developer staged\n')
  git(lab.repoDir, 'add', '--', 'notes.txt')
  writeFileSync(join(lab.repoDir, 'tracked.txt'), 'developer unstaged\n')
  writeFileSync(join(lab.repoDir, 'developer-untracked.txt'), 'developer untracked\n')
  const before = {
    head: text(lab.repoDir, 'rev-parse', 'HEAD'),
    branch: text(lab.repoDir, 'symbolic-ref', '--short', 'HEAD'),
    status: text(lab.repoDir, 'status', '--porcelain=v1', '-uall'),
    stagedDiff: text(lab.repoDir, 'diff', '--cached'),
    indexBlob: text(lab.repoDir, 'rev-parse', ':notes.txt'),
    notes: readFileSync(join(lab.repoDir, 'notes.txt')),
    tracked: readFileSync(join(lab.repoDir, 'tracked.txt')),
    untracked: readFileSync(join(lab.repoDir, 'developer-untracked.txt'))
  }
  const created = createWorkspace(lab, 'SYNTH-B', lab.base)
  assert.equal(created.ok, true)
  const ticketPath = workspace('SYNTH-B')
  assert.equal(Buffer.compare(readFileSync(join(ticketPath, 'tracked.txt')), baseTracked), 0)
  assert.equal(Buffer.compare(readFileSync(join(ticketPath, 'notes.txt')), baseNotes), 0)
  assert.equal(lstatSync(join(ticketPath, 'developer-untracked.txt'), { throwIfNoEntry: false }), undefined)
  assert.deepEqual(inspectWorkspace(lab, 'SYNTH-B').changes,
    { staged: [], unstaged: [], untracked: [], ignored: [], conflicts: [] })
  writeFileSync(join(ticketPath, 'tracked.txt'), 'ticket exercise\n')
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), before.head)
  assert.equal(text(lab.repoDir, 'symbolic-ref', '--short', 'HEAD'), before.branch)
  assert.equal(text(lab.repoDir, 'status', '--porcelain=v1', '-uall'), before.status)
  assert.equal(text(lab.repoDir, 'diff', '--cached'), before.stagedDiff)
  assert.equal(text(lab.repoDir, 'rev-parse', ':notes.txt'), before.indexBlob)
  assert.equal(Buffer.compare(readFileSync(join(lab.repoDir, 'notes.txt')), before.notes), 0)
  assert.equal(Buffer.compare(readFileSync(join(lab.repoDir, 'tracked.txt')), before.tracked), 0)
  assert.equal(Buffer.compare(readFileSync(join(lab.repoDir, 'developer-untracked.txt')), before.untracked), 0)
  assert.equal(text(lab.repoDir, 'stash', 'list'), '')
})

test('refuses branch, directory, registration, invalid base and traversal collisions without mutation', t => {
  const { lab, git, text, workspace } = fixture(t)
  git(lab.repoDir, 'branch', 'ticket/COLL-BRANCH', lab.base)
  const branchAttempt = createWorkspace(lab, 'COLL-BRANCH', lab.base)
  assert.equal(branchAttempt.ok, false)
  assert.equal(branchAttempt.reason, 'branch-exists')
  assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/COLL-BRANCH'), lab.base)
  assert.equal(lstatSync(workspace('COLL-BRANCH'), { throwIfNoEntry: false }), undefined)
  const directory = workspace('COLL-DIR')
  mkdirSync(directory)
  writeFileSync(join(directory, 'sentinel.txt'), 'keep\n')
  const directoryAttempt = createWorkspace(lab, 'COLL-DIR', lab.base)
  assert.equal(directoryAttempt.ok, false)
  assert.equal(directoryAttempt.reason, 'directory-exists')
  assert.equal(readFileSync(join(directory, 'sentinel.txt'), 'utf8'), 'keep\n')
  assertBranchAbsent(lab, 'refs/heads/ticket/COLL-DIR')
  assert.equal(createWorkspace(lab, 'COLL-REG', lab.base).ok, true)
  const registeredPath = workspace('COLL-REG')
  writeFileSync(join(registeredPath, 'existing.txt'), 'existing\n')
  const registrations = worktreeListing(lab)
  const primaryHead = text(lab.repoDir, 'rev-parse', 'HEAD')
  const registeredAttempt = createWorkspace(lab, 'COLL-REG', lab.base)
  assert.equal(registeredAttempt.ok, false)
  assert.equal(registeredAttempt.reason, 'workspace-registered')
  assert.equal(readFileSync(join(registeredPath, 'existing.txt'), 'utf8'), 'existing\n')
  assert.equal(worktreeListing(lab), registrations)
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), primaryHead)
  const invalidAttempt = createWorkspace(lab, 'COLL-BASE', '0'.repeat(40))
  assert.equal(invalidAttempt.ok, false)
  assert.equal(invalidAttempt.reason, 'base-invalid')
  assert.equal(lstatSync(workspace('COLL-BASE'), { throwIfNoEntry: false }), undefined)
  assertBranchAbsent(lab, 'refs/heads/ticket/COLL-BASE')
  const malformed = createWorkspace(lab, 'COLL-FORMAT', 'not-a-commit')
  assert.equal(malformed.ok, false)
  assert.equal(malformed.reason, 'base-invalid')
  const tree = text(lab.repoDir, 'rev-parse', 'HEAD^{tree}')
  const treeAttempt = createWorkspace(lab, 'COLL-TREE', tree)
  assert.equal(treeAttempt.ok, false)
  assert.equal(treeAttempt.reason, 'base-invalid')
  const traversal = createWorkspace(lab, '../escape', lab.base)
  assert.equal(traversal.ok, false)
  assert.equal(traversal.reason, 'invalid-ticket')
  assert.equal(lstatSync(join(lab.root, 'escape'), { throwIfNoEntry: false }), undefined)
})

test('rediscovers interrupted work from fresh disk metadata without resuming or removing it', t => {
  const { lab, text, workspace } = fixture(t)
  const ticket = 'SYNTH-D'
  assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
  const path = workspace(ticket)
  writeFileSync(join(path, 'tracked.txt'), 'recovered working change\n')
  writeFileSync(join(path, 'staged.txt'), 'recovered staged work\n')
  text(path, 'add', '--', 'staged.txt')
  writeFileSync(join(path, 'untracked.txt'), 'recovered untracked work\n')
  const head = text(path, 'rev-parse', 'HEAD')
  const files = {
    tracked: readFileSync(join(path, 'tracked.txt')),
    staged: readFileSync(join(path, 'staged.txt')),
    untracked: readFileSync(join(path, 'untracked.txt'))
  }
  const before = inspectWorkspace(lab, ticket)
  assert.equal(before.ok, true)
  const root = lab.root
  const fresh = openLab(root)
  assert.equal(fresh.base, lab.base)
  assert.equal(fresh.token, lab.token)
  const discovered = discoverWorkspace(root, ticket)
  assert.equal(discovered.ok, true)
  assert.equal(discovered.found, true)
  assert.equal(discovered.registered, true)
  assert.equal(discovered.exists, true)
  assert.equal(discovered.owned, true)
  assert.equal(discovered.branchAttached, true)
  assert.equal(discovered.branch, 'ticket/' + ticket)
  assert.equal(discovered.revision, head)
  assert.deepEqual(discovered.changes, before.changes)
  assert.deepEqual(discovered.changes, {
    staged: ['staged.txt'], unstaged: ['tracked.txt'], untracked: ['untracked.txt'], ignored: [], conflicts: []
  })
  assert.equal(lstatSync(path, { throwIfNoEntry: false })?.isDirectory(), true)
  assert.equal(text(path, 'rev-parse', 'HEAD'), head)
  assert.equal(Buffer.compare(readFileSync(join(path, 'tracked.txt')), files.tracked), 0)
  assert.equal(Buffer.compare(readFileSync(join(path, 'staged.txt')), files.staged), 0)
  assert.equal(Buffer.compare(readFileSync(join(path, 'untracked.txt')), files.untracked), 0)
  assert.deepEqual(inspectWorkspace(lab, ticket).changes, before.changes)
  assert.match(worktreeListing(lab), new RegExp('branch refs/heads/ticket/' + ticket))
  const missing = discoverWorkspace(root, 'SYNTH-NONE')
  assert.equal(missing.ok, true)
  assert.equal(missing.found, false)
  assert.equal(discoverWorkspace(root, '../escape').reason, 'invalid-ticket')
  assert.equal(discoverWorkspace(join(root, '..'), ticket).reason, 'ownership')
})

test('refuses cleanup for staged, unstaged, untracked and ignored work', t => {
  const { lab, git, workspace } = fixture(t)
  {
    const ticket = 'SYNTH-E1'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const bytes = Buffer.from('staged value\n')
    writeFileSync(join(path, 'staged-new.txt'), bytes)
    git(path, 'add', '--', 'staged-new.txt')
    expectRefusal(lab, ticket, path, 'staged-changes', 'staged-new.txt', bytes)
  }
  {
    const ticket = 'SYNTH-E2'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const bytes = Buffer.from('unstaged value\n')
    writeFileSync(join(path, 'tracked.txt'), bytes)
    expectRefusal(lab, ticket, path, 'unstaged-changes', 'tracked.txt', bytes)
  }
  {
    const ticket = 'SYNTH-E3'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const bytes = Buffer.from('untracked value\n')
    writeFileSync(join(path, 'untracked.txt'), bytes)
    expectRefusal(lab, ticket, path, 'untracked-files', 'untracked.txt', bytes)
  }
  {
    const ticket = 'SYNTH-E4'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const bytes = Buffer.from('ignored valuable work\n')
    writeFileSync(join(path, 'ignored.log'), bytes)
    const info = inspectWorkspace(lab, ticket)
    assert.deepEqual(info.changes.ignored, ['ignored.log'])
    assert.deepEqual(info.changes.untracked, [])
    expectRefusal(lab, ticket, path, 'ignored-files', 'ignored.log', bytes)
  }
  assert.equal(cleanupWorkspace(lab, '../escape').reason, 'invalid-ticket')
})

test('refuses cleanup for clean unintegrated commits and unexpected branch or revision changes', t => {
  const { lab, git, text, workspace } = fixture(t)
  {
    const ticket = 'SYNTH-E5'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const bytes = Buffer.from('committed work\n')
    writeFileSync(join(path, 'tracked.txt'), bytes)
    git(path, 'add', '--', 'tracked.txt')
    git(path, 'commit', '-q', '-m', 'synthetic unintegrated work')
    const commit = text(path, 'rev-parse', 'HEAD')
    assert.notEqual(commit, lab.base)
    assert.equal(text(path, 'status', '--porcelain=v1'), '')
    expectRefusal(lab, ticket, path, 'unintegrated-commits', 'tracked.txt', bytes)
    assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + ticket), commit)
  }
  {
    const ticket = 'SYNTH-E6'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    git(path, 'checkout', '-q', '-b', 'other/E6')
    expectRefusal(lab, ticket, path, 'branch-mismatch')
    assert.equal(text(path, 'symbolic-ref', '--short', 'HEAD'), 'other/E6')
  }
  {
    const ticket = 'SYNTH-E7'
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const tree = text(path, 'rev-parse', 'HEAD^{tree}')
    const unrelated = git(path, 'commit-tree', tree, '-m', 'unrelated root').trim()
    git(path, 'update-ref', 'refs/heads/ticket/' + ticket, unrelated)
    assert.equal(text(path, 'rev-parse', 'HEAD'), unrelated)
    expectRefusal(lab, ticket, path, 'revision-mismatch')
  }
})

test('refuses cleanup when ownership is foreign and preserves both repositories', t => {
  const { lab, git, workspace } = fixture(t)
  const foreign = track(t, createLab())
  const ticket = 'SYNTH-FOREIGN'
  const target = workspace(ticket)
  const added = runGit(foreign, foreign.repoDir, ['worktree', 'add', '-b', 'ticket/' + ticket, target, foreign.base])
  assert.equal(added.status, 0, added.stderr)
  writeFileSync(join(target, 'foreign-sentinel.txt'), 'foreign work\n')
  const foreignList = worktreeListing(foreign)
  const labList = worktreeListing(lab)
  const result = cleanupWorkspace(lab, ticket)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'ownership')
  assert.equal(readFileSync(join(target, 'foreign-sentinel.txt'), 'utf8'), 'foreign work\n')
  assert.equal(worktreeListing(foreign), foreignList)
  assert.equal(worktreeListing(lab), labList)
  assert.equal(inspectWorkspace(lab, ticket).owned, false)
  git(target, 'status', '--porcelain=v1')
})

test('safe cleanup removes eligible synthetic worktrees including clean integrated commits', t => {
  const { lab, git, text, workspace } = fixture(t)
  const cleanTicket = 'SYNTH-SAFE'
  assert.equal(createWorkspace(lab, cleanTicket, lab.base).ok, true)
  const cleanPath = workspace(cleanTicket)
  const primaryHead = text(lab.repoDir, 'rev-parse', 'HEAD')
  const primaryStatus = text(lab.repoDir, 'status', '--porcelain=v1')
  const cleanResult = cleanupWorkspace(lab, cleanTicket)
  assert.equal(cleanResult.ok, true)
  assert.equal(lstatSync(cleanPath, { throwIfNoEntry: false }), undefined)
  assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + cleanTicket), lab.base)
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), primaryHead)
  assert.equal(text(lab.repoDir, 'status', '--porcelain=v1'), primaryStatus)
  const integratedTicket = 'SYNTH-INTEGRATED'
  assert.equal(createWorkspace(lab, integratedTicket, lab.base).ok, true)
  const integratedPath = workspace(integratedTicket)
  writeFileSync(join(integratedPath, 'tracked.txt'), 'integrated work\n')
  git(integratedPath, 'add', '--', 'tracked.txt')
  git(integratedPath, 'commit', '-q', '-m', 'integrated work')
  const commit = text(integratedPath, 'rev-parse', 'HEAD')
  git(lab.repoDir, 'merge', '-q', '--ff-only', 'ticket/' + integratedTicket)
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), commit)
  assert.equal(readFileSync(join(lab.repoDir, 'tracked.txt'), 'utf8'), 'integrated work\n')
  const integratedResult = cleanupWorkspace(lab, integratedTicket)
  assert.equal(integratedResult.ok, true)
  assert.equal(lstatSync(integratedPath, { throwIfNoEntry: false }), undefined)
  assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + integratedTicket), commit)
  const records = worktreeListing(lab)
  assert.doesNotMatch(records, new RegExp('ticket/' + integratedTicket))
  assert.doesNotMatch(records, new RegExp('ticket/' + cleanTicket))
})

test('contains missing workspace, invalid base, incomplete creation and failed Git operation', t => {
  const { lab, git, text, workspace } = fixture(t)
  assert.equal(createWorkspace(lab, 'SYNTH-KEEP', lab.base).ok, true)
  const keep = workspace('SYNTH-KEEP')
  writeFileSync(join(keep, 'tracked.txt'), 'keep working\n')
  const keepHead = text(keep, 'rev-parse', 'HEAD')
  const keepBytes = readFileSync(join(keep, 'tracked.txt'))
  assert.equal(createWorkspace(lab, 'SYNTH-MISSING', lab.base).ok, true)
  const missing = workspace('SYNTH-MISSING')
  rmSync(missing, { recursive: true })
  const missingInfo = inspectWorkspace(lab, 'SYNTH-MISSING')
  assert.equal(missingInfo.ok, true)
  assert.equal(missingInfo.found, true)
  assert.equal(missingInfo.registered, true)
  assert.equal(missingInfo.exists, false)
  assert.equal(missingInfo.owned, false)
  const missingCleanup = cleanupWorkspace(lab, 'SYNTH-MISSING')
  assert.equal(missingCleanup.ok, false)
  assert.equal(missingCleanup.reason, 'workspace-unavailable')
  assert.match(worktreeListing(lab), /SYNTH-MISSING/)
  const badBase = createWorkspace(lab, 'SYNTH-BADBASE', '0'.repeat(40))
  assert.equal(badBase.ok, false)
  assert.equal(badBase.reason, 'base-invalid')
  assert.equal(lstatSync(workspace('SYNTH-BADBASE'), { throwIfNoEntry: false }), undefined)
  const partial = workspace('SYNTH-PARTIAL')
  mkdirSync(partial)
  writeFileSync(join(partial, 'partial.txt'), 'partial work\n')
  const partialCreate = createWorkspace(lab, 'SYNTH-PARTIAL', lab.base)
  assert.equal(partialCreate.ok, false)
  assert.equal(partialCreate.reason, 'directory-exists')
  assert.equal(readFileSync(join(partial, 'partial.txt'), 'utf8'), 'partial work\n')
  const partialCleanup = cleanupWorkspace(lab, 'SYNTH-PARTIAL')
  assert.equal(partialCleanup.ok, false)
  assert.equal(partialCleanup.reason, 'ownership')
  assert.equal(readFileSync(join(partial, 'partial.txt'), 'utf8'), 'partial work\n')
  const lockedTicket = 'SYNTH-LOCKED'
  const lock = join(lab.repoDir, '.git', 'refs', 'heads', 'ticket', lockedTicket + '.lock')
  mkdirSync(dirname(lock), { recursive: true })
  writeFileSync(lock, 'synthetic lock\n')
  const lockedCreate = createWorkspace(lab, lockedTicket, lab.base)
  assert.equal(lockedCreate.ok, false)
  assert.equal(lockedCreate.reason, 'git-failed')
  assert.equal(lockedCreate.uncertain, true)
  assert.equal(readFileSync(lock, 'utf8'), 'synthetic lock\n')
  const records = worktreeListing(lab)
  assert.doesNotMatch(records, new RegExp('ticket/' + lockedTicket))
  assert.equal(lstatSync(keep, { throwIfNoEntry: false })?.isDirectory(), true)
  assert.equal(Buffer.compare(readFileSync(join(keep, 'tracked.txt')), keepBytes), 0)
  assert.equal(text(keep, 'rev-parse', 'HEAD'), keepHead)
  assert.match(records, /branch refs\/heads\/ticket\/SYNTH-KEEP/)
  const discovered = discoverWorkspace(lab.root, 'SYNTH-KEEP')
  assert.equal(discovered.ok, true)
  assert.equal(discovered.found, true)
  assert.equal(discovered.owned, true)
  assert.equal(discovered.exists, true)
  assert.equal(git(lab.repoDir, 'rev-parse', 'HEAD').trimEnd(), lab.base)
})

test('refuses discovery and cleanup for hidden assume-unchanged and skip-worktree changes', t => {
  const { lab, git, text, workspace } = fixture(t)
  const cases = [
    ['SYNTH-HIDDEN-AU', '--assume-unchanged', /^[a-z] tracked\.txt$/],
    ['SYNTH-HIDDEN-SW', '--skip-worktree', /^S tracked\.txt$/]
  ]
  for (const [ticket, flag, pattern] of cases) {
    assert.equal(createWorkspace(lab, ticket, lab.base).ok, true)
    const path = workspace(ticket)
    const bytes = Buffer.from('hidden change for ' + flag + '\n')
    writeFileSync(join(path, 'tracked.txt'), bytes)
    git(path, 'update-index', flag, 'tracked.txt')
    const flags = git(path, 'ls-files', '-v', '-z').split('\0').filter(Boolean)
    assert.ok(flags.some(entry => pattern.test(entry)), 'hidden index flag must be present')
    const head = text(path, 'rev-parse', 'HEAD')
    const branch = text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + ticket)
    const registrations = worktreeListing(lab)
    const info = inspectWorkspace(lab, ticket)
    assert.equal(info.ok, true)
    assert.equal(info.owned, true)
    assert.equal(info.indexReliable, false)
    assert.equal(info.changes, null)
    assert.equal(info.reason, 'index-uncertain')
    const discovered = discoverWorkspace(lab.root, ticket)
    assert.equal(discovered.ok, true)
    assert.equal(discovered.owned, true)
    assert.equal(discovered.indexReliable, false)
    assert.equal(discovered.changes, null)
    assert.equal(discovered.reason, 'index-uncertain')
    const result = cleanupWorkspace(lab, ticket)
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'index-uncertain')
    assert.equal(Buffer.compare(readFileSync(join(path, 'tracked.txt')), bytes), 0)
    assert.deepEqual(git(path, 'ls-files', '-v', '-z').split('\0').filter(Boolean), flags)
    assert.equal(text(path, 'rev-parse', 'HEAD'), head)
    assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + ticket), branch)
    assert.equal(worktreeListing(lab), registrations)
    assert.equal(lstatSync(path, { throwIfNoEntry: false })?.isDirectory(), true)
  }
})

test('rejects effective repository metadata redirection before mutation', t => {
  const first = track(t, createLab())
  const second = track(t, createLab())
  const keepTicket = 'SYNTH-KEEP'
  assert.equal(createWorkspace(first, keepTicket, first.base).ok, true)
  const keepPath = join(first.worktreesDir, keepTicket)
  writeFileSync(join(keepPath, 'keep-sentinel.txt'), 'keep before redirect\n')
  const firstHead = textIn(first, first.repoDir, 'rev-parse', 'HEAD')
  const firstRegistrations = worktreeListing(first)
  const secondRefs = gitIn(second, second.repoDir, 'for-each-ref', '--format=%(refname) %(objectname)')
  const secondHead = textIn(second, second.repoDir, 'rev-parse', 'HEAD')
  const secondBranch = textIn(second, second.repoDir, 'symbolic-ref', '--short', 'HEAD')
  const secondRegistrations = worktreeListing(second)
  const secondTracked = readFileSync(join(second.repoDir, 'tracked.txt'))
  const secondNotes = readFileSync(join(second.repoDir, 'notes.txt'))
  const secondConfig = readFileSync(join(second.repoDir, '.git', 'config'))
  const firstGitDir = join(first.repoDir, '.git')
  const secondGitDir = realpathSync(join(second.repoDir, '.git'))
  const commondir = join(firstGitDir, 'commondir')
  assert.equal(lstatSync(commondir, { throwIfNoEntry: false }), undefined)
  writeFileSync(commondir, relative(firstGitDir, secondGitDir).replaceAll('\\', '/') + '\n')
  try {
    assert.throws(() => openLab(first.root))
    const inspect = inspectWorkspace(first, keepTicket)
    assert.equal(inspect.ok, false)
    assert.equal(inspect.reason, 'repository-mismatch')
    const created = createWorkspace(first, 'SYNTH-REDIRECT', first.base)
    assert.equal(created.ok, false)
    assert.equal(created.reason, 'repository-mismatch')
    assert.equal(lstatSync(join(first.worktreesDir, 'SYNTH-REDIRECT'), { throwIfNoEntry: false }), undefined)
    assert.equal(lstatSync(join(second.worktreesDir, 'SYNTH-REDIRECT'), { throwIfNoEntry: false }), undefined)
    const cleaned = cleanupWorkspace(first, keepTicket)
    assert.equal(cleaned.ok, false)
    assert.equal(cleaned.reason, 'repository-mismatch')
    assert.equal(readFileSync(join(keepPath, 'keep-sentinel.txt'), 'utf8'), 'keep before redirect\n')
    assert.equal(gitIn(second, second.repoDir, 'for-each-ref', '--format=%(refname) %(objectname)'), secondRefs)
    assert.equal(textIn(second, second.repoDir, 'rev-parse', 'HEAD'), secondHead)
    assert.equal(textIn(second, second.repoDir, 'symbolic-ref', '--short', 'HEAD'), secondBranch)
    assert.equal(worktreeListing(second), secondRegistrations)
    assert.equal(Buffer.compare(readFileSync(join(second.repoDir, 'tracked.txt')), secondTracked), 0)
    assert.equal(Buffer.compare(readFileSync(join(second.repoDir, 'notes.txt')), secondNotes), 0)
    assert.equal(Buffer.compare(readFileSync(join(second.repoDir, '.git', 'config')), secondConfig), 0)
    assertBranchAbsent(second, 'refs/heads/ticket/SYNTH-REDIRECT')
    assertBranchPresent(second, 'refs/heads/main')
  } finally {
    rmSync(commondir, { force: true })
  }
  assert.equal(worktreeListing(first), firstRegistrations)
  assert.equal(textIn(first, first.repoDir, 'rev-parse', 'HEAD'), firstHead)
  assert.equal(readFileSync(join(keepPath, 'keep-sentinel.txt'), 'utf8'), 'keep before redirect\n')
})

test('refuses redirected linked inspection and preserves ignored-only work', t => {
  const { lab, git, text, workspace } = fixture(t)
  const ticket = 'SYNTH-REDIRECT'
  assert.equal(createWorkspace(lab, ticket).ok, true)
  const path = workspace(ticket)
  const bytes = Buffer.from('ignored work must survive\r\n')
  writeFileSync(join(path, 'ignored.log'), bytes)
  assert.deepEqual(inspectWorkspace(lab, ticket).changes,
    { staged: [], unstaged: [], untracked: [], ignored: ['ignored.log'], conflicts: [] })
  expectRefusal(lab, ticket, path, 'ignored-files', 'ignored.log', bytes)
  const primary = () => ['.gitignore', 'tracked.txt', 'notes.txt'].map(name => readFileSync(join(lab.repoDir, name)))
  const before = primary()
  const registrations = worktreeListing(lab)
  const refs = () => git(lab.repoDir, 'show-ref', '--heads', '--head')
  const heads = refs()
  git(lab.repoDir, 'config', '--local', 'extensions.worktreeConfig', 'true')
  git(path, 'config', '--worktree', 'core.worktree', lab.repoDir.replaceAll('\\', '/'))
  assert.ok(samePath(text(path, 'rev-parse', '--show-toplevel'), lab.repoDir))
  assert.equal(text(path, 'status', '--porcelain=v2', '--ignored=matching', '-uall'), '')
  const info = inspectWorkspace(lab, ticket)
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { discoverWorkspace } from ${JSON.stringify(pathToFileURL(cli).href)}
    console.log(JSON.stringify(discoverWorkspace(process.argv[1], process.argv[2])))
  `, lab.root, ticket], { encoding: 'utf8', windowsHide: true })
  assert.equal(child.status, 0, child.stderr)
  const fresh = JSON.parse(child.stdout)
  expectRefusal(lab, ticket, path, 'repository-mismatch', 'ignored.log', bytes)
  for (const result of [info, fresh]) {
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'repository-mismatch')
    assert.equal(result.owned, false)
    assert.equal(result.changes, null)
    assert.equal(result.indexReliable, null)
  }
  assert.equal(worktreeListing(lab), registrations)
  assert.equal(refs(), heads)
  assert.deepEqual(primary(), before)
})

test('refuses inconsistent backward and forward worktree registration metadata', t => {
  const { lab, git, text, workspace } = fixture(t)
  const first = 'SYNTH-SWAP1'
  const second = 'SYNTH-SWAP2'
  assert.equal(createWorkspace(lab, first, lab.base).ok, true)
  assert.equal(createWorkspace(lab, second, lab.base).ok, true)
  const firstPath = workspace(first)
  const secondPath = workspace(second)
  const firstBytes = readFileSync(join(firstPath, 'tracked.txt'))
  const secondBytes = readFileSync(join(secondPath, 'tracked.txt'))
  const forward = path => {
    const value = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(readFileSync(join(path, '.git'), 'utf8'))
    assert.ok(value)
    return realpathSync(resolve(path, value[1]))
  }
  const firstAdmin = forward(firstPath)
  const secondAdmin = forward(secondPath)
  const firstBacklink = readFileSync(join(firstAdmin, 'gitdir'), 'utf8')
  const secondBacklink = readFileSync(join(secondAdmin, 'gitdir'), 'utf8')
  writeFileSync(join(firstAdmin, 'gitdir'), secondBacklink)
  writeFileSync(join(secondAdmin, 'gitdir'), firstBacklink)
  const listing = worktreeListing(lab)
  assert.match(listing, new RegExp('ticket/' + first))
  assert.match(listing, new RegExp('ticket/' + second))
  for (const ticket of [first, second]) {
    const info = inspectWorkspace(lab, ticket)
    assert.equal(info.ok, false)
    assert.equal(info.owned, false)
    assert.equal(info.reason, 'registration-mismatch')
    const discovered = discoverWorkspace(lab.root, ticket)
    assert.equal(discovered.ok, false)
    assert.equal(discovered.owned, false)
    assert.equal(discovered.reason, 'registration-mismatch')
    const result = cleanupWorkspace(lab, ticket)
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'registration-mismatch')
    assert.equal(text(lab.repoDir, 'rev-parse', '--verify', 'refs/heads/ticket/' + ticket), lab.base)
    assert.equal(lstatSync(workspace(ticket), { throwIfNoEntry: false })?.isDirectory(), true)
  }
  assert.equal(Buffer.compare(readFileSync(join(firstPath, 'tracked.txt')), firstBytes), 0)
  assert.equal(Buffer.compare(readFileSync(join(secondPath, 'tracked.txt')), secondBytes), 0)
  git(firstPath, 'status', '--porcelain=v1')
})

test('rejects an alternate valid commit when creating from the recorded base', t => {
  const { lab, git, text, workspace } = fixture(t)
  const alternate = git(lab.repoDir, 'commit-tree', lab.base + '^{tree}', '-m', 'alternate root').trim()
  assert.notEqual(alternate, lab.base)
  assert.equal(text(lab.repoDir, 'rev-parse', '--verify', alternate + '^{commit}'), alternate)
  const primaryHead = text(lab.repoDir, 'rev-parse', 'HEAD')
  const attempted = createWorkspace(lab, 'SYNTH-ALT', alternate)
  assert.equal(attempted.ok, false)
  assert.equal(attempted.reason, 'base-mismatch')
  assertBranchAbsent(lab, 'refs/heads/ticket/SYNTH-ALT')
  assert.equal(lstatSync(workspace('SYNTH-ALT'), { throwIfNoEntry: false }), undefined)
  assert.doesNotMatch(worktreeListing(lab), /SYNTH-ALT/)
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), primaryHead)
  assert.equal(text(lab.repoDir, 'status', '--porcelain=v1'), '')
})

test('distinguishes expected ref absence from unexpected Git inspection failure', t => {
  const { lab, text, workspace } = fixture(t)
  assertBranchAbsent(lab, 'refs/heads/ticket/ABSENT')
  const packedRefs = join(lab.repoDir, '.git', 'packed-refs')
  assert.equal(lstatSync(packedRefs, { throwIfNoEntry: false }), undefined)
  writeFileSync(packedRefs, 'not a valid packed refs file\n')
  try {
    const inspection = runGit(lab, lab.repoDir, ['show-ref', '--verify', '--quiet', 'refs/heads/ticket/ABSENT'])
    assert.equal(inspection.error, false)
    assert.notEqual(inspection.status, 0)
    assert.notEqual(inspection.status, 1)
    const attempted = createWorkspace(lab, 'SYNTH-FAILURE', lab.base)
    assert.equal(attempted.ok, false)
    assert.equal(attempted.reason, 'git-failed')
    assert.equal(lstatSync(workspace('SYNTH-FAILURE'), { throwIfNoEntry: false }), undefined)
  } finally {
    rmSync(packedRefs, { force: true })
  }
  assert.doesNotMatch(worktreeListing(lab), /SYNTH-FAILURE/)
  assertBranchAbsent(lab, 'refs/heads/ticket/SYNTH-FAILURE')
  assert.equal(text(lab.repoDir, 'rev-parse', 'HEAD'), lab.base)
})

test('rejects a supplied demo factory before it can redirect scenario writes', t => {
  const { lab } = fixture(t)
  const outside = mkdtempSync(join(realpathSync(tmpdir()), 'worktree lab outside-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  for (const name of ['notes.txt', 'tracked.txt']) writeFileSync(join(outside, name), 'external ' + name + '\n')
  const snapshot = () => readdirSync(outside).sort().map(name => [name, readFileSync(join(outside, name))])
  const before = snapshot()
  assert.equal(runGit(lab, outside, ['rev-parse', '--git-dir']).status, 128)
  let calls = 0
  const report = runDemo({ createLab() {
    if (++calls <= 2) return track(t, createLab())
    if (calls === 3) return { ...lab, repoDir: outside }
    throw Error('unexpected allocation')
  } })
  assert.deepEqual(snapshot(), before)
  assert.equal(calls, 0)
  assert.equal(report.status, 'blocked')
  assert.equal(report.reason, 'arguments')
  assert.throws(() => createLab({ afterAllocate: () => calls++ }), /arguments/)
  assert.equal(calls, 0)
  assert.ok(lstatSync(lab.root).isDirectory())
})

// Fail one real setup after the owner marker is written. Keep injection out of the lab API.
function failSetup(t, attempt, tamper, action) {
  const mkdir = fs.mkdirSync
  let root
  const mock = t.mock.method(fs, 'mkdirSync', (path, ...args) => {
    if (basename(path) !== 'empty-template' || --attempt !== 0) return mkdir(path, ...args)
    const parent = dirname(path)
    assert.ok(samePath(dirname(parent), tmpdir()) && basename(parent).startsWith('photohuman worktree lab-'))
    assert.deepEqual(readdirSync(parent), ['.worktree-lab-owner'])
    root = parent
    if (tamper) writeFileSync(join(root, '.worktree-lab-owner'), 'tampered\n')
    throw Error('injected setup failure')
  })
  syncBuiltinESMExports()
  try {
    action()
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
    assert.ok(root)
    if (tamper) {
      assert.equal(lstatSync(root).isDirectory(), true)
      assert.deepEqual(readdirSync(root), ['.worktree-lab-owner'])
      const marker = join(root, '.worktree-lab-owner')
      assert.equal(readFileSync(marker, 'utf8'), 'tampered\n')
      unlinkSync(marker)
      rmdirSync(root)
    }
    assert.equal(lstatSync(root, { throwIfNoEntry: false }), undefined)
  }
}

test('accounts for partial fixture setup cleanup failures deterministically', t => {
  for (const tamper of [false, true]) {
    failSetup(t, 1, tamper, () => {
      assert.throws(createLab, error => error.message === 'lab-setup-failed' && Boolean(error.teardownFailed) === tamper)
    })
  }
})

test('excludes unrelated fixtures from teardown accounting when probe setup fails', t => {
  const { lab } = fixture(t)
  for (const tamper of [false, true]) {
    failSetup(t, 1, tamper, () => {
      const report = runDemo()
      assert.equal(report.status, 'blocked')
      assert.equal(report.reason, tamper ? 'lab-setup-teardown-failed' : 'lab-setup')
      assert.equal(report.fixtureTeardown, false)
    })
  }
  assert.ok(lstatSync(lab.root).isDirectory())
})

test('blocks the demonstration when disposal of the probe fails', t => {
  let probe
  const removal = t.mock.method(fs, 'rmSync', root => {
    probe = openLab(root)
    throw Error('injected removal failure')
  })
  syncBuiltinESMExports()
  try {
    const report = runDemo()
    assert.ok(probe && lstatSync(probe.root).isDirectory())
    assert.equal(report.status, 'blocked')
    assert.equal(report.reason, 'teardown-unavailable')
    assert.equal(report.fixtureTeardown, false)
  } finally {
    removal.mock.restore()
    syncBuiltinESMExports()
    if (probe) assert.equal(disposeLab(probe).ok, true)
  }
})

test('reports fixture teardown failure when partial setup cleanup cannot be established', t => {
  failSetup(t, 2, true, () => {
    const report = runDemo()
    assert.equal(report.status, 'fail')
    assert.equal(report.fixtureTeardown, false)
    assert.equal(report.reason, 'assertion-and-teardown-failed')
    assert.equal(report.scenarios['A-isolated-workspace'], 'fail')
    assert.equal(report.isolation, false)
  })
})

test('isolates inherited user Git attributes, excludes and Git environment', t => {
  const xdg = mkdtempSync(join(realpathSync(tmpdir()), 'worktree lab xdg-'))
  t.after(() => rmSync(xdg, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  mkdirSync(join(xdg, 'git'), { recursive: true })
  writeFileSync(join(xdg, 'git', 'attributes'), 'tracked.txt text eol=crlf\n')
  writeFileSync(join(xdg, 'git', 'ignore'), 'user-ignored.txt\n')
  writeFileSync(join(xdg, 'git', 'config'), '[core]\n\tautocrlf = true\n')
  const previous = {
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    GIT_CONFIG_COUNT: process.env.GIT_CONFIG_COUNT,
    GIT_CONFIG_KEY_0: process.env.GIT_CONFIG_KEY_0,
    GIT_CONFIG_VALUE_0: process.env.GIT_CONFIG_VALUE_0
  }
  process.env.XDG_CONFIG_HOME = xdg
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = 'core.autocrlf'
  process.env.GIT_CONFIG_VALUE_0 = 'true'
  try {
    const lab = track(t, createLab())
    assert.equal(createWorkspace(lab, 'SYNTH-CONFIG', lab.base).ok, true)
    const path = join(lab.worktreesDir, 'SYNTH-CONFIG')
    assert.equal(Buffer.compare(readFileSync(join(path, 'tracked.txt')),
      readFileSync(join(lab.repoDir, 'tracked.txt'))), 0)
    assert.equal(readFileSync(join(path, 'tracked.txt'), 'utf8'), 'synthetic base\n')
    writeFileSync(join(path, 'user-ignored.txt'), 'not globally ignored\n')
    const info = inspectWorkspace(lab, 'SYNTH-CONFIG')
    assert.equal(info.indexReliable, true)
    assert.deepEqual(info.changes.untracked, ['user-ignored.txt'])
    assert.deepEqual(info.changes.ignored, [])
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('rejects an overlapping temporary parent before creating files inside a simulated checkout', t => {
  const simulated = mkdtempSync(join(realpathSync(tmpdir()), 'worktree lab simulated checkout-'))
  t.after(() => rmSync(simulated, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  mkdirSync(join(simulated, 'tools', 'dev-auto'), { recursive: true })
  const copiedTool = join(simulated, 'tools', 'dev-auto', 'worktree-lab.mjs')
  writeFileSync(copiedTool, readFileSync(cli))
  const tempParent = join(simulated, 'temp-parent')
  mkdirSync(tempParent)
  const beforeRoot = readdirSync(simulated).sort()
  const beforeTemp = readdirSync(tempParent)
  const child = spawnSync(process.execPath, [copiedTool], {
    cwd: simulated,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, TEMP: tempParent, TMP: tempParent, TMPDIR: tempParent }
  })
  assert.equal(child.status, 2, child.stdout)
  assert.equal(child.stderr, '')
  const report = JSON.parse(child.stdout)
  assert.equal(report.status, 'blocked')
  assert.equal(report.reason, 'lab-setup')
  assert.equal(report.fixtureTeardown, false)
  assert.deepEqual(readdirSync(simulated).sort(), beforeRoot)
  assert.deepEqual(readdirSync(tempParent), beforeTemp)
})

test('tears down only owned temporary roots and refuses tampering and foreign paths', t => {
  const safe = track(t, createLab())
  assert.equal(lstatSync(safe.root).isDirectory(), true)
  assert.equal(disposeLab(safe).ok, true)
  assert.equal(lstatSync(safe.root, { throwIfNoEntry: false }), undefined)

  const tampered = track(t, createLab())
  const tracked = join(tampered.repoDir, 'tracked.txt')
  const ownerPath = join(tampered.root, '.worktree-lab-owner')
  try {
    writeFileSync(ownerPath, 'wrong\n')
    const refused = disposeLab(tampered)
    assert.equal(refused.ok, false)
    assert.equal(refused.reason, 'teardown-refused')
    assert.equal(lstatSync(tampered.root, { throwIfNoEntry: false })?.isDirectory(), true)
    assert.equal(readFileSync(tracked, 'utf8'), 'synthetic base\n')
    writeFileSync(ownerPath, tampered.token + '\n')
    assert.equal(disposeLab(tampered).ok, true)
    assert.equal(lstatSync(tampered.root, { throwIfNoEntry: false }), undefined)
  } finally {
    if (lstatSync(tampered.root, { throwIfNoEntry: false })) {
      try {
        writeFileSync(ownerPath, tampered.token + '\n')
      } catch {
        // Preserve the root if ownership cannot be safely restored for test cleanup.
      }
    }
  }

  const external = mkdtempSync(join(realpathSync(tmpdir()), 'worktree lab outside-'))
  t.after(() => rmSync(external, { recursive: true, force: true }))
  writeFileSync(join(external, 'sentinel.txt'), 'outside\n')
  const fake = disposeLab({
    root: external,
    repoDir: join(external, 'primary'),
    worktreesDir: join(external, 'worktrees'),
    hooksDir: join(external, 'hooks'),
    token: '0'.repeat(32),
    base: '0'.repeat(40),
    env: {}
  })
  assert.equal(fake.ok, false)
  assert.equal(readFileSync(join(external, 'sentinel.txt'), 'utf8'), 'outside\n')
  assert.throws(() => openLab(external))
})

test('refuses teardown when a directory junction is present', t => {
  const linked = track(t, createLab())
  const external = mkdtempSync(join(realpathSync(tmpdir()), 'worktree lab outside-'))
  t.after(() => rmSync(external, { recursive: true, force: true }))
  writeFileSync(join(external, 'sentinel.txt'), 'outside\n')
  const link = join(linked.root, 'linked')
  let linkedToOutside = false
  try {
    try {
      symlinkSync(external, link, process.platform === 'win32' ? 'junction' : 'dir')
      linkedToOutside = true
    } catch (error) {
      const cleanup = disposeLab(linked)
      assert.equal(cleanup.ok, true)
      assert.equal(lstatSync(linked.root, { throwIfNoEntry: false }), undefined)
      if (['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL'].includes(error?.code)) {
        t.skip('directory junction creation unavailable: ' + error.code)
        return
      }
      throw error
    }
    const refused = disposeLab(linked)
    assert.equal(refused.ok, false)
    assert.equal(refused.reason, 'teardown-refused')
    assert.equal(readFileSync(join(external, 'sentinel.txt'), 'utf8'), 'outside\n')
    assert.equal(lstatSync(linked.root, { throwIfNoEntry: false })?.isDirectory(), true)
  } finally {
    if (linkedToOutside && lstatSync(link, { throwIfNoEntry: false })) {
      if (process.platform === 'win32') rmdirSync(link)
      else unlinkSync(link)
    }
  }
  assert.equal(disposeLab(linked).ok, true)
  assert.equal(lstatSync(linked.root, { throwIfNoEntry: false }), undefined)
  assert.equal(readFileSync(join(external, 'sentinel.txt'), 'utf8'), 'outside\n')
})

test('emits a compact JSON report and uses exit code 2 when blocked', () => {
  const first = spawnSync(process.execPath, [cli], { cwd: repository, encoding: 'utf8' })
  assert.equal(first.status, 0, first.stdout)
  assert.equal(first.stderr, '')
  assert.equal(first.stdout.trim().includes('\n'), false)
  const expected = {
    version: 1,
    status: 'pass',
    reason: null,
    scenarios: {
      'A-isolated-workspace': 'pass',
      'B-developer-work-preservation': 'pass',
      'C-collision-refusal': 'pass',
      'D-interrupted-recovery': 'pass',
      'E-controlled-cleanup': 'pass',
      'F-failure-containment': 'pass'
    },
    isolation: true,
    developerWorkPreserved: true,
    collisionRefusal: true,
    interruptedRecovery: true,
    unsafeCleanupRefused: true,
    safeCleanup: true,
    fixtureTeardown: true
  }
  assert.deepEqual(JSON.parse(first.stdout), expected)
  const blocked = spawnSync(process.execPath, [cli, '--help'], { cwd: repository, encoding: 'utf8' })
  assert.equal(blocked.status, 2)
  assert.equal(blocked.stderr, '')
  const report = JSON.parse(blocked.stdout)
  assert.equal(report.status, 'blocked')
  assert.equal(report.reason, 'arguments')
  assert.equal(Object.values(report.scenarios).every(value => value === 'blocked'), true)
  assert.equal(report.isolation, false)
  assert.equal(report.fixtureTeardown, false)
})
