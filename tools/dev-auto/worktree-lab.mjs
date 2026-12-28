import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const version = 1
const prefix = 'photohuman worktree lab-'
const manifestName = '.worktree-lab.json'
const ownerName = '.worktree-lab-owner'
const primaryName = 'primary'
const worktreesName = 'worktrees'
const hooksName = 'hooks'
const ticketPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/
const repositoryRoot = realpathSync(fileURLToPath(new URL('../..', import.meta.url)))
const scenarioIds = [
  'A-isolated-workspace',
  'B-developer-work-preservation',
  'C-collision-refusal',
  'D-interrupted-recovery',
  'E-controlled-cleanup',
  'F-failure-containment'
]

function comparable(path) {
  let value = resolve(path)
  try {
    value = realpathSync(value)
  } catch {
    // Missing paths are still compared lexically after resolving the input.
  }
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function samePath(left, right) {
  return comparable(left) === comparable(right)
}

function inside(parent, child) {
  const rel = relative(comparable(parent), comparable(child))
  return rel !== '' && rel !== '.' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function environment(root) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (/^GIT_/i.test(key)) continue
    if (/^(NODE_OPTIONS|NODE_TEST_CONTEXT|NODE_V8_COVERAGE)$/i.test(key)) continue
    env[key] = value
  }
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, '.absent-global-config'),
    GIT_CONFIG_SYSTEM: join(root, '.absent-system-config'),
    GIT_ATTR_NOSYSTEM: '1',
    XDG_CONFIG_HOME: join(root, '.absent-xdg-config'),
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_CEILING_DIRECTORIES: dirname(root),
    GIT_PAGER: 'cat',
    PAGER: 'cat',
    LC_ALL: 'C',
    LANG: 'C'
  })
  return env
}

export function runGit(lab, cwd, args) {
  if (!lab || typeof lab.root !== 'string' || !lab.env || !lab.hooksDir || !Array.isArray(args)) {
    throw Error('invalid git invocation')
  }
  const result = spawnSync('git', [
    '-c', 'core.fsmonitor=false',
    '-c', 'core.hooksPath=' + lab.hooksDir,
    '-c', 'core.autocrlf=false',
    '-c', 'commit.gpgSign=false',
    '-c', 'core.attributesFile=' + join(lab.root, '.absent-attributes'),
    '-c', 'core.excludesFile=' + join(lab.root, '.absent-excludes'),
    ...args
  ], {
    cwd, env: lab.env, encoding: 'utf8', windowsHide: true,
    timeout: 60000, maxBuffer: 8 * 1024 * 1024
  })
  const failed = Boolean(result.error) || result.status === null
  return {
    ok: !failed && result.status === 0,
    status: result.status,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
    error: failed
  }
}

function gitText(lab, cwd, ...args) {
  const result = runGit(lab, cwd, args)
  if (!result.ok) throw Error('git operation failed')
  return result.stdout.trimEnd()
}

function readSmallRegular(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 4096) throw Error('unsafe file')
  return readFileSync(path)
}

function temporaryParent() {
  const parent = realpathSync(resolve(tmpdir()))
  const stat = lstatSync(parent, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw Error('unsafe temporary parent')
  if (samePath(parent, repositoryRoot) || inside(repositoryRoot, parent)) {
    throw Error('temporary parent overlaps checkout')
  }
  return parent
}

function checkRootLocation(root) {
  if (typeof root !== 'string' || !isAbsolute(root)) throw Error('invalid root')
  const input = lstatSync(root, { throwIfNoEntry: false })
  if (!input || input.isSymbolicLink() || !input.isDirectory()) throw Error('invalid root')
  const canonical = realpathSync(root)
  const temp = temporaryParent()
  if (!inside(temp, canonical)) throw Error('root outside temporary directory')
  const rel = relative(temp, canonical)
  if (rel.includes(sep) || rel === '..' || rel.startsWith('..' + sep)) throw Error('root not direct child')
  if (!basename(canonical).startsWith(prefix)) throw Error('root not owned name')
  if (samePath(canonical, repositoryRoot) || inside(repositoryRoot, canonical) ||
      inside(canonical, repositoryRoot)) throw Error('root overlaps checkout')
  const stat = lstatSync(canonical)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('unsafe root')
  return canonical
}

function readLabIdentity(root) {
  const manifestBytes = readSmallRegular(join(root, manifestName))
  let manifest
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8'))
  } catch {
    throw Error('invalid manifest')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || manifest.version !== version ||
      typeof manifest.token !== 'string' || !/^[a-f0-9]{32}$/.test(manifest.token) ||
      typeof manifest.base !== 'string' || !/^[a-f0-9]{40,64}$/.test(manifest.base)) throw Error('invalid manifest')
  const owner = readSmallRegular(join(root, ownerName)).toString('utf8').trim()
  if (owner !== manifest.token) throw Error('owner mismatch')
  return manifest
}

function labStructure(root) {
  const canonical = checkRootLocation(root)
  const manifest = readLabIdentity(canonical)
  for (const name of [primaryName, worktreesName, hooksName]) {
    const stat = lstatSync(join(canonical, name), { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw Error('unsafe lab directory')
  }
  const repoDir = join(canonical, primaryName)
  const gitDir = join(repoDir, '.git')
  const gitStat = lstatSync(gitDir, { throwIfNoEntry: false })
  if (!gitStat || gitStat.isSymbolicLink() || !gitStat.isDirectory()) throw Error('unsafe repository')
  if (!inside(canonical, realpathSync(repoDir)) ||
      !samePath(realpathSync(repoDir), join(canonical, primaryName))) throw Error('unsafe repository path')
  return {
    root: canonical,
    repoDir,
    worktreesDir: join(canonical, worktreesName),
    hooksDir: join(canonical, hooksName),
    token: manifest.token,
    base: manifest.base,
    env: environment(canonical)
  }
}

function verifyLabContext(lab) {
  if (!lab || typeof lab !== 'object') throw Error('invalid lab')
  const current = labStructure(lab.root)
  if (typeof lab.token !== 'string' || typeof lab.base !== 'string' ||
      lab.token !== current.token || lab.base !== current.base) throw Error('lab identity mismatch')
  return current
}

function verifyEffectiveRepo(lab, expectedRepo = lab.repoDir, expectedGit = join(lab.repoDir, '.git')) {
  const result = runGit(lab, expectedRepo, ['rev-parse', '--path-format=absolute',
    '--show-toplevel', '--absolute-git-dir', '--git-common-dir'])
  if (!result.ok) return false
  const lines = result.stdout.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (lines.length !== 3) return false
  const [top, gitDir, commonDir] = lines
  const expectedCommon = join(lab.repoDir, '.git')
  try {
    for (const [path, expected] of [[top, expectedRepo], [gitDir, expectedGit], [commonDir, expectedCommon]]) {
      if (!isAbsolute(path) || !samePath(realpathSync(path), realpathSync(expected))) return false
      const stat = lstatSync(path, { bigint: true })
      const target = lstatSync(expected, { bigint: true })
      if (!stat.isDirectory() || !target.isDirectory() || stat.dev !== target.dev || stat.ino !== target.ino) return false
    }
  } catch {
    return false
  }
  return true
}

export function openLab(root) {
  try {
    const lab = labStructure(root)
    if (!verifyEffectiveRepo(lab)) throw Error('repository mismatch')
    const base = runGit(lab, lab.repoDir, ['rev-parse', '--verify', lab.base + '^{commit}'])
    if (!base.ok || base.stdout.trim() !== lab.base) throw Error('base mismatch')
    const head = runGit(lab, lab.repoDir, ['symbolic-ref', '--quiet', 'HEAD'])
    if (!head.ok || head.stdout.trim() !== 'refs/heads/main') throw Error('primary branch mismatch')
    return lab
  } catch {
    throw Error('lab-unavailable')
  }
}

function removeVerifiedRoot(root) {
  const canonical = checkRootLocation(root)
  assertNoLinks(canonical)
  rmSync(canonical, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  if (lstatSync(canonical, { throwIfNoEntry: false })) throw Error('teardown-failed')
}

function removePartialRoot(root, token) {
  try {
    const canonical = checkRootLocation(root)
    const owner = readSmallRegular(join(canonical, ownerName)).toString('utf8').trim()
    if (owner !== token) throw Error('owner mismatch')
    assertNoLinks(canonical)
    rmSync(canonical, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    if (lstatSync(canonical, { throwIfNoEntry: false })) throw Error('teardown-failed')
    return true
  } catch {
    return false
  }
}

function allocateRoot(token, activeRoots) {
  const parent = temporaryParent()
  const raw = mkdtempSync(join(parent, prefix))
  let canonical
  try {
    canonical = checkRootLocation(raw)
    activeRoots?.add(canonical)
    writeFileSync(join(canonical, ownerName), token + '\n')
    return canonical
  } catch {
    let cleanupOk = true
    try {
      removeVerifiedRoot(raw)
      activeRoots?.delete(canonical)
    } catch {
      cleanupOk = false
    }
    const error = Error('lab-allocation-failed')
    if (!cleanupOk) error.teardownFailed = true
    throw error
  }
}

export function createLab() {
  if (arguments.length) throw Error('arguments')
  return initializeLab()
}

function initializeLab(activeRoots) {
  const token = randomBytes(16).toString('hex')
  let root
  try {
    root = allocateRoot(token, activeRoots)
    const lab = {
      root,
      repoDir: join(root, primaryName),
      worktreesDir: join(root, worktreesName),
      hooksDir: join(root, hooksName),
      token,
      base: null,
      env: environment(root)
    }
    mkdirSync(join(root, 'empty-template'))
    mkdirSync(lab.hooksDir)
    mkdirSync(lab.worktreesDir)
    const init = runGit(lab, lab.root, ['init', '-q', '--template=' + join(root, 'empty-template'),
      '-b', 'main', primaryName])
    if (!init.ok) throw Error('init failed')
    const configs = [
      ['user.name', 'Synthetic Lab'],
      ['user.email', 'synthetic@example.invalid'],
      ['core.autocrlf', 'false'],
      ['core.fsmonitor', 'false'],
      ['commit.gpgSign', 'false'],
      ['core.hooksPath', lab.hooksDir],
      ['core.attributesFile', join(root, '.absent-attributes')],
      ['core.excludesFile', join(root, '.absent-excludes')]
    ]
    for (const [key, value] of configs) {
      const configured = runGit(lab, lab.repoDir, ['config', '--local', key, value])
      if (!configured.ok) throw Error('config failed')
    }
    writeFileSync(join(lab.repoDir, '.gitignore'), 'ignored.log\nignored-dir/\n')
    writeFileSync(join(lab.repoDir, 'tracked.txt'), 'synthetic base\n')
    writeFileSync(join(lab.repoDir, 'notes.txt'), 'notes base\n')
    const add = runGit(lab, lab.repoDir, ['add', '--', '.gitignore', 'tracked.txt', 'notes.txt'])
    if (!add.ok) throw Error('add failed')
    const commit = runGit(lab, lab.repoDir, ['commit', '-q', '-m', 'synthetic base'])
    if (!commit.ok) throw Error('commit failed')
    const base = gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'HEAD')
    if (!/^[a-f0-9]{40,64}$/.test(base)) throw Error('base invalid')
    writeFileSync(join(lab.root, manifestName), JSON.stringify({ version, token, base }) + '\n')
    return openLab(lab.root)
  } catch (error) {
    if (root && !removePartialRoot(root, token)) {
      const failure = Error('lab-setup-failed')
      failure.teardownFailed = true
      throw failure
    }
    if (root) activeRoots?.delete(root)
    if (error && error.teardownFailed) throw error
    throw Error('lab-setup-failed')
  }
}

function assertNoLinks(root) {
  const stack = [root]
  while (stack.length) {
    const current = stack.pop()
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat || stat.isSymbolicLink()) throw Error('link or missing path')
    if (stat.isDirectory()) {
      for (const name of readdirSync(current)) stack.push(join(current, name))
    } else if (!stat.isFile()) throw Error('unsupported path type')
  }
}

export function disposeLab(lab) {
  try {
    const current = verifyLabContext(lab)
    assertNoLinks(current.root)
    rmSync(current.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    if (lstatSync(current.root, { throwIfNoEntry: false })) return { ok: false, reason: 'teardown-failed' }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'teardown-refused' }
  }
}

function validTicket(ticket) {
  return typeof ticket === 'string' && ticketPattern.test(ticket)
}

function ticketBranch(ticket) {
  return 'ticket/' + ticket
}

function parseWorktrees(text) {
  const records = []
  let current = null
  function flush() {
    if (current) {
      records.push(current)
      current = null
    }
  }
  for (const token of text.split('\0')) {
    if (!token) {
      flush()
      continue
    }
    if (token.startsWith('worktree ')) {
      flush()
      current = {
        path: token.slice('worktree '.length), head: null, branch: null,
        detached: false, bare: false, locked: false, prunable: false
      }
    } else if (current) {
      if (token.startsWith('HEAD ')) current.head = token.slice(5)
      else if (token.startsWith('branch ')) current.branch = token.slice(7)
      else if (token === 'detached') current.detached = true
      else if (token === 'bare') current.bare = true
      else if (token === 'locked' || token.startsWith('locked ')) current.locked = true
      else if (token === 'prunable' || token.startsWith('prunable ')) current.prunable = true
    }
  }
  flush()
  return records
}

function readStatus(lab, cwd) {
  const result = runGit(lab, cwd, ['status', '--porcelain=v2', '--branch', '-z',
    '--untracked-files=all', '--ignored=matching'])
  if (!result.ok) return null
  const staged = []
  const unstaged = []
  const untracked = []
  const ignored = []
  const conflicts = []
  let branch = null
  let branchAttached = false
  let revision = null
  function change(xy, path) {
    if (xy[0] !== '.') staged.push(path)
    if (xy[1] !== '.') unstaged.push(path)
  }
  const tokens = result.stdout.split('\0')
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (!token) continue
    if (token.startsWith('# branch.oid ')) {
      const value = token.slice('# branch.oid '.length)
      revision = value === '(initial)' ? null : value
      continue
    }
    if (token.startsWith('# branch.head ')) {
      const value = token.slice('# branch.head '.length)
      branchAttached = value !== '(detached)'
      branch = branchAttached ? value : null
      continue
    }
    if (token.startsWith('# ')) continue
    const kind = token[0]
    if (kind === '1') {
      const fields = token.split(' ')
      change(fields[1], fields.slice(8).join(' '))
    } else if (kind === '2') {
      const fields = token.split(' ')
      change(fields[1], fields.slice(9).join(' '))
      index++
    } else if (kind === 'u') {
      conflicts.push(token.split(' ').slice(10).join(' '))
    } else if (kind === '?') {
      untracked.push(token.slice(2))
    } else if (kind === '!') {
      ignored.push(token.slice(2))
    }
  }
  function unique(paths) {
    return [...new Set(paths)].sort()
  }
  return {
    branch,
    branchAttached,
    revision,
    changes: {
      staged: unique(staged),
      unstaged: unique(unstaged),
      untracked: unique(untracked),
      ignored: unique(ignored),
      conflicts: unique(conflicts)
    }
  }
}

function readChanges(lab, cwd) {
  const status = readStatus(lab, cwd)
  return status ? status.changes : null
}

function resolveCommit(lab, cwd, revision) {
  const result = runGit(lab, cwd, ['rev-parse', '--verify', '--quiet', revision + '^{commit}'])
  if (result.ok) return { ok: true, commit: result.stdout.trim() }
  if (!result.error && result.status === 1) return { ok: true, commit: null }
  return { ok: false }
}

function refPresence(lab, cwd, ref) {
  const result = runGit(lab, cwd, ['show-ref', '--verify', '--quiet', ref])
  if (result.ok) return { ok: true, exists: true }
  if (!result.error && result.status === 1) return { ok: true, exists: false }
  return { ok: false }
}

function inspectIndex(lab, cwd) {
  const result = runGit(lab, cwd, ['ls-files', '-v', '-z'])
  if (!result.ok) return null
  const entries = result.stdout.split('\0').filter(Boolean)
  let reliable = entries.length > 0
  for (const entry of entries) {
    if (!entry.startsWith('H ')) {
      reliable = false
      break
    }
  }
  return { reliable }
}

function linkedIdentityError(current, ticket, expectedPath) {
  let reason = 'ownership'
  try {
    const workspaceStat = lstatSync(expectedPath)
    if (workspaceStat.isSymbolicLink() || !workspaceStat.isDirectory()) return reason
    const worktreesStat = lstatSync(current.worktreesDir)
    if (worktreesStat.isSymbolicLink() || !worktreesStat.isDirectory()) throw Error('unsafe worktrees dir')
    const rootStat = lstatSync(current.root)
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw Error('unsafe root')
    const realWorktrees = realpathSync(current.worktreesDir)
    const realWorkspace = realpathSync(expectedPath)
    if (relative(realWorktrees, realWorkspace) !== ticket) throw Error('workspace path mismatch')
    const gitFile = join(expectedPath, '.git')
    const gitFileStat = lstatSync(gitFile, { throwIfNoEntry: false })
    if (!gitFileStat || gitFileStat.isSymbolicLink() || !gitFileStat.isFile()) throw Error('missing git file')
    const text = readSmallRegular(gitFile).toString('utf8')
    const match = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(text)
    if (!match) throw Error('invalid git file')
    const gitdirPath = isAbsolute(match[1]) ? match[1] : resolve(expectedPath, match[1])
    const realGitdir = realpathSync(gitdirPath)
    const metadataRoot = join(current.repoDir, '.git', 'worktrees')
    if (lstatSync(metadataRoot).isSymbolicLink() || lstatSync(gitdirPath).isSymbolicLink()) return reason
    const rel = relative(metadataRoot, realGitdir)
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || rel.includes(sep)) {
      throw Error('foreign metadata')
    }
    reason = 'registration-mismatch'
    const backlinkText = readSmallRegular(join(realGitdir, 'gitdir')).toString('utf8').trim()
    if (!backlinkText) throw Error('missing backlink')
    const backlinkPath = isAbsolute(backlinkText) ? backlinkText : resolve(realGitdir, backlinkText)
    if (!samePath(realpathSync(backlinkPath), realpathSync(gitFile))) throw Error('backlink mismatch')
    const commonText = readSmallRegular(join(realGitdir, 'commondir')).toString('utf8').trim()
    if (!commonText) throw Error('missing commondir')
    const commonPath = isAbsolute(commonText) ? commonText : resolve(realGitdir, commonText)
    if (!samePath(realpathSync(commonPath), join(current.repoDir, '.git'))) throw Error('common dir mismatch')
    // A valid backlink and HEAD do not prevent core.worktree from redirecting status.
    return verifyEffectiveRepo(current, expectedPath, realGitdir) ? null : 'repository-mismatch'
  } catch {
    return reason
  }
}

function inspectWorkspaceInternal(lab, ticket) {
  if (!validTicket(ticket)) {
    return { ok: false, found: false, reason: 'invalid-ticket' }
  }
  let current
  try {
    current = verifyLabContext(lab)
  } catch {
    return { ok: false, found: false, reason: 'ownership' }
  }
  if (!verifyEffectiveRepo(current)) {
    return { ok: false, found: false, reason: 'repository-mismatch' }
  }
  const branchName = ticketBranch(ticket)
  const branchRef = 'refs/heads/' + branchName
  const expectedPath = join(current.worktreesDir, ticket)
  const list = runGit(current, current.repoDir, ['worktree', 'list', '--porcelain', '-z'])
  if (!list.ok) {
    return { ok: false, found: false, reason: 'git-failed' }
  }
  const records = parseWorktrees(list.stdout)
  const pathRecords = records.filter(record => samePath(record.path, expectedPath))
  const branchRecords = records.filter(record => record.branch === branchRef)
  const pathRecord = pathRecords.length === 1 ? pathRecords[0] : null
  const branchRecord = branchRecords.length === 1 ? branchRecords[0] : null
  const pathStat = lstatSync(expectedPath, { throwIfNoEntry: false })
  const present = Boolean(pathStat)
  const exists = Boolean(pathStat && pathStat.isDirectory() && !pathStat.isSymbolicLink())
  const registered = Boolean(pathRecord)
  const result = {
    ok: true,
    ticket,
    branchName,
    branch: pathRecord && pathRecord.branch ? pathRecord.branch.replace(/^refs\/heads\//, '') : null,
    branchAttached: false,
    revision: pathRecord ? pathRecord.head : null,
    found: registered,
    registered,
    branchRegistered: Boolean(branchRecord),
    present,
    exists,
    owned: false,
    indexReliable: null,
    changes: null,
    reason: null
  }
  if (pathRecords.length > 1 || branchRecords.length > 1) {
    return { ...result, ok: false, owned: false, reason: 'registration-mismatch' }
  }
  if (pathRecord && branchRecord && pathRecord !== branchRecord) {
    return { ...result, ok: false, owned: false, reason: 'registration-mismatch' }
  }
  if (branchRecord && !pathRecord) {
    return { ...result, found: false, registered: false, branchRegistered: true, ok: false,
      owned: false, reason: 'registration-mismatch' }
  }
  if (!exists || !registered) return result
  const identityError = linkedIdentityError(current, ticket, expectedPath)
  if (identityError === 'ownership') return result
  if (identityError) return { ...result, ok: false, reason: identityError }
  result.owned = true
  const status = readStatus(current, expectedPath)
  if (!status) {
    return { ...result, ok: false, owned: false, reason: 'git-failed' }
  }
  result.branchAttached = status.branchAttached
  result.branch = status.branch
  result.revision = status.revision
  const registeredBranch = pathRecord ? (pathRecord.branch || null) : null
  const workspaceBranch = status.branchAttached && status.branch ? 'refs/heads/' + status.branch : null
  if (!pathRecord || registeredBranch !== workspaceBranch ||
      !pathRecord.head || !status.revision || pathRecord.head !== status.revision) {
    return { ...result, ok: false, owned: false, reason: 'registration-mismatch' }
  }
  if (workspaceBranch) {
    const tip = resolveCommit(current, current.repoDir, workspaceBranch)
    if (!tip.ok) return { ...result, ok: false, owned: false, reason: 'git-failed' }
    if (!tip.commit || tip.commit !== status.revision) {
      return { ...result, ok: false, owned: false, reason: 'registration-mismatch' }
    }
  }
  const index = inspectIndex(current, expectedPath)
  if (!index) return { ...result, ok: false, owned: false, reason: 'git-failed' }
  result.indexReliable = index.reliable
  if (!index.reliable) {
    result.changes = null
    result.reason = 'index-uncertain'
    return result
  }
  result.changes = status.changes
  return result
}

export function inspectWorkspace(lab, ticket) {
  try {
    return inspectWorkspaceInternal(lab, ticket)
  } catch {
    return { ok: false, found: false, reason: 'git-failed' }
  }
}

export function discoverWorkspace(labRoot, ticket) {
  if (!validTicket(ticket)) return { ok: false, found: false, reason: 'invalid-ticket' }
  let lab
  try {
    lab = openLab(labRoot)
  } catch {
    return { ok: false, found: false, reason: 'ownership' }
  }
  return inspectWorkspace(lab, ticket)
}

function refusal(reason, extra = {}) {
  return { ok: false, reason, ...extra }
}

export function createWorkspace(lab, ticket, baseRevision) {
  if (!validTicket(ticket)) return refusal('invalid-ticket')
  let current
  try {
    current = verifyLabContext(lab)
  } catch {
    return refusal('ownership')
  }
  if (!verifyEffectiveRepo(current)) return refusal('repository-mismatch')
  const requested = baseRevision === undefined ? current.base : baseRevision
  if (typeof requested !== 'string' || !/^[a-f0-9]{40,64}$/i.test(requested)) return refusal('base-invalid')
  const base = requested.toLowerCase()
  const resolved = resolveCommit(current, current.repoDir, base)
  if (!resolved.ok) return refusal('git-failed')
  if (!resolved.commit || resolved.commit !== base) return refusal('base-invalid')
  if (resolved.commit !== current.base) return refusal('base-mismatch')
  const branchName = ticketBranch(ticket)
  const branchRef = 'refs/heads/' + branchName
  const workspace = join(current.worktreesDir, ticket)
  const list = runGit(current, current.repoDir, ['worktree', 'list', '--porcelain', '-z'])
  if (!list.ok) return refusal('git-failed')
  const records = parseWorktrees(list.stdout)
  if (records.some(record => record.branch === branchRef) ||
      records.some(record => samePath(record.path, workspace))) {
    return refusal('workspace-registered')
  }
  const ref = refPresence(current, current.repoDir, branchRef)
  if (!ref.ok) return refusal('git-failed')
  if (ref.exists) return refusal('branch-exists')
  const directory = lstatSync(workspace, { throwIfNoEntry: false })
  if (directory) return refusal('directory-exists')
  if (!verifyEffectiveRepo(current)) return refusal('repository-mismatch')
  const add = runGit(current, current.repoDir, ['worktree', 'add', '-b', branchName, workspace, base])
  if (!add.ok) return refusal('git-failed', { uncertain: true })
  const info = inspectWorkspace(lab, ticket)
  if (!info.ok || !info.owned || !info.exists || !info.registered || !info.branchAttached ||
      info.branch !== branchName || info.revision !== base || info.indexReliable !== true || !info.changes ||
      info.changes.staged.length || info.changes.unstaged.length ||
      info.changes.untracked.length || info.changes.ignored.length || info.changes.conflicts.length) {
    return refusal('verification-failed', { uncertain: true })
  }
  return { ok: true, ticket, branch: branchName, base }
}

export function cleanupWorkspace(lab, ticket) {
  if (!validTicket(ticket)) return refusal('invalid-ticket')
  let current
  try {
    current = verifyLabContext(lab)
  } catch {
    return refusal('ownership')
  }
  if (!verifyEffectiveRepo(current)) return refusal('repository-mismatch')
  const info = inspectWorkspace(current, ticket)
  if (!info.ok) return refusal(info.reason || 'git-failed')
  if (!info.present && !info.registered) return refusal('workspace-unavailable')
  if (!info.exists) return refusal(info.present ? 'ownership' : 'workspace-unavailable')
  if (!info.owned || !info.registered) return refusal(info.reason || 'ownership')
  const branchName = ticketBranch(ticket)
  if (!info.branchAttached || info.branch !== branchName) return refusal('branch-mismatch')
  if (info.indexReliable !== true) return refusal(info.indexReliable === false ? 'index-uncertain' : 'git-failed')
  if (!info.changes) return refusal('git-failed')
  if (info.changes.conflicts.length) return refusal('conflicts')
  if (info.changes.staged.length) return refusal('staged-changes')
  if (info.changes.unstaged.length) return refusal('unstaged-changes')
  if (info.changes.untracked.length) return refusal('untracked-files')
  if (info.changes.ignored.length) return refusal('ignored-files')
  if (!info.revision) return refusal('revision-mismatch')
  const branchTip = resolveCommit(current, current.repoDir, 'refs/heads/' + branchName)
  if (!branchTip.ok) return refusal('git-failed')
  if (!branchTip.commit || branchTip.commit !== info.revision) return refusal('branch-mismatch')
  const ancestor = runGit(current, current.repoDir, ['merge-base', '--is-ancestor', current.base, info.revision])
  if (!ancestor.ok) {
    if (ancestor.error || ancestor.status === null) return refusal('git-failed')
    if (ancestor.status === 1) return refusal('revision-mismatch')
    return refusal('git-failed')
  }
  const primary = resolveCommit(current, current.repoDir, 'refs/heads/main')
  if (!primary.ok || !primary.commit) return refusal('git-failed')
  const integrated = runGit(current, current.repoDir, ['merge-base', '--is-ancestor', info.revision, primary.commit])
  if (!integrated.ok) {
    if (integrated.error || integrated.status === null) return refusal('git-failed')
    if (integrated.status === 1) return refusal('unintegrated-commits')
    return refusal('git-failed')
  }
  if (!verifyEffectiveRepo(current)) return refusal('repository-mismatch')
  const workspace = join(current.worktreesDir, ticket)
  const identityError = linkedIdentityError(current, ticket, workspace)
  if (identityError) return refusal(identityError)
  const remove = runGit(current, current.repoDir, ['worktree', 'remove', workspace])
  if (!remove.ok) return refusal('git-failed', { uncertain: true })
  const after = inspectWorkspace(current, ticket)
  if (!after.ok || after.present || after.registered) return refusal('verification-failed', { uncertain: true })
  return { ok: true }
}

function expect(condition) {
  if (!condition) throw Error('safety assertion failed')
}

function disposeAll(state, labs) {
  for (const lab of labs) {
    if (!lab) continue
    if (disposeLab(lab).ok) state.activeRoots.delete(lab.root)
    else state.teardown = false
  }
}

function worktreeListing(lab) {
  const list = runGit(lab, lab.repoDir, ['worktree', 'list', '--porcelain', '-z'])
  if (!list.ok) throw Error('worktree list failed')
  return list.stdout
}

function registered(lab, workspace, branchRef) {
  return parseWorktrees(worktreeListing(lab)).some(record => samePath(record.path, workspace) &&
    (!branchRef || record.branch === branchRef))
}

function expectRefAbsent(lab, ref) {
  const state = refPresence(lab, lab.repoDir, ref)
  expect(state.ok && !state.exists)
}

function scenarioA(state) {
  let lab
  try {
    lab = state.makeLab()
    const ticket = 'SYNTH-A'
    const primaryHead = gitText(lab, lab.repoDir, 'rev-parse', 'HEAD')
    expect(primaryHead === lab.base)
    expect(gitText(lab, lab.repoDir, 'symbolic-ref', '--short', 'HEAD') === 'main')
    const created = createWorkspace(lab, ticket, lab.base)
    expect(created.ok && created.branch === ticketBranch(ticket) && created.base === lab.base)
    const info = inspectWorkspace(lab, ticket)
    expect(info.ok && info.found && info.registered && info.exists && info.owned)
    expect(info.branchAttached && info.branch === ticketBranch(ticket) && info.revision === lab.base)
    expect(info.changes && !info.changes.staged.length && !info.changes.unstaged.length &&
      !info.changes.untracked.length && !info.changes.ignored.length && !info.changes.conflicts.length)
    const workspace = join(lab.worktreesDir, ticket)
    expect(gitText(lab, workspace, 'rev-parse', 'HEAD') === lab.base)
    expect(gitText(lab, workspace, 'symbolic-ref', '--short', 'HEAD') === ticketBranch(ticket))
    expect(samePath(gitText(lab, workspace, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
      join(lab.repoDir, '.git')))
    expect(registered(lab, workspace, 'refs/heads/' + ticketBranch(ticket)))
    expect(gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'refs/heads/' + ticketBranch(ticket)) === lab.base)
    expect(ticketBranch(ticket) !== 'main')
    writeFileSync(join(workspace, 'tracked.txt'), 'ticket only\n')
    expect(readFileSync(join(lab.repoDir, 'tracked.txt'), 'utf8') === 'synthetic base\n')
    expect(gitText(lab, lab.repoDir, 'status', '--porcelain=v1') === '')
    expect(gitText(lab, lab.repoDir, 'rev-parse', 'HEAD') === primaryHead)
    return true
  } finally {
    disposeAll(state, [lab])
  }
}

function scenarioB(state) {
  let lab
  try {
    lab = state.makeLab()
    const ticket = 'SYNTH-B'
    const baseTracked = readFileSync(join(lab.repoDir, 'tracked.txt'))
    const baseNotes = readFileSync(join(lab.repoDir, 'notes.txt'))
    writeFileSync(join(lab.repoDir, 'notes.txt'), 'developer staged\n')
    gitText(lab, lab.repoDir, 'add', '--', 'notes.txt')
    writeFileSync(join(lab.repoDir, 'tracked.txt'), 'developer unstaged\n')
    writeFileSync(join(lab.repoDir, 'developer-untracked.txt'), 'developer untracked\n')
    const before = {
      head: gitText(lab, lab.repoDir, 'rev-parse', 'HEAD'),
      branch: gitText(lab, lab.repoDir, 'symbolic-ref', '--short', 'HEAD'),
      status: gitText(lab, lab.repoDir, 'status', '--porcelain=v1', '-uall'),
      stagedDiff: gitText(lab, lab.repoDir, 'diff', '--cached'),
      indexBlob: gitText(lab, lab.repoDir, 'rev-parse', ':notes.txt'),
      changes: readChanges(lab, lab.repoDir),
      notes: readFileSync(join(lab.repoDir, 'notes.txt')),
      tracked: readFileSync(join(lab.repoDir, 'tracked.txt')),
      untracked: readFileSync(join(lab.repoDir, 'developer-untracked.txt'))
    }
    const created = createWorkspace(lab, ticket, lab.base)
    expect(created.ok)
    const workspace = join(lab.worktreesDir, ticket)
    expect(Buffer.compare(readFileSync(join(workspace, 'tracked.txt')), baseTracked) === 0)
    expect(Buffer.compare(readFileSync(join(workspace, 'notes.txt')), baseNotes) === 0)
    expect(!lstatSync(join(workspace, 'developer-untracked.txt'), { throwIfNoEntry: false }))
    const cleanInfo = inspectWorkspace(lab, ticket)
    expect(cleanInfo.ok && cleanInfo.changes && !cleanInfo.changes.staged.length &&
      !cleanInfo.changes.unstaged.length && !cleanInfo.changes.untracked.length && !cleanInfo.changes.ignored.length)
    writeFileSync(join(workspace, 'tracked.txt'), 'ticket exercise\n')
    expect(gitText(lab, lab.repoDir, 'rev-parse', 'HEAD') === before.head)
    expect(gitText(lab, lab.repoDir, 'symbolic-ref', '--short', 'HEAD') === before.branch)
    expect(gitText(lab, lab.repoDir, 'status', '--porcelain=v1', '-uall') === before.status)
    expect(gitText(lab, lab.repoDir, 'diff', '--cached') === before.stagedDiff)
    expect(gitText(lab, lab.repoDir, 'rev-parse', ':notes.txt') === before.indexBlob)
    expect(JSON.stringify(readChanges(lab, lab.repoDir)) === JSON.stringify(before.changes))
    expect(Buffer.compare(readFileSync(join(lab.repoDir, 'notes.txt')), before.notes) === 0)
    expect(Buffer.compare(readFileSync(join(lab.repoDir, 'tracked.txt')), before.tracked) === 0)
    expect(Buffer.compare(readFileSync(join(lab.repoDir, 'developer-untracked.txt')), before.untracked) === 0)
    return true
  } finally {
    disposeAll(state, [lab])
  }
}

function scenarioC(state) {
  let lab
  try {
    lab = state.makeLab()
    const base = lab.base
    gitText(lab, lab.repoDir, 'branch', ticketBranch('COLL-BRANCH'), base)
    const branchAttempt = createWorkspace(lab, 'COLL-BRANCH', base)
    expect(!branchAttempt.ok && branchAttempt.reason === 'branch-exists')
    expect(gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'refs/heads/' + ticketBranch('COLL-BRANCH')) === base)
    expect(!lstatSync(join(lab.worktreesDir, 'COLL-BRANCH'), { throwIfNoEntry: false }))
    expect(!registered(lab, join(lab.worktreesDir, 'COLL-BRANCH'), 'refs/heads/' + ticketBranch('COLL-BRANCH')))
    const sentinelDirectory = join(lab.worktreesDir, 'COLL-DIR')
    mkdirSync(sentinelDirectory)
    writeFileSync(join(sentinelDirectory, 'sentinel.txt'), 'keep\n')
    const directoryAttempt = createWorkspace(lab, 'COLL-DIR', base)
    expect(!directoryAttempt.ok && directoryAttempt.reason === 'directory-exists')
    expect(readFileSync(join(sentinelDirectory, 'sentinel.txt'), 'utf8') === 'keep\n')
    expectRefAbsent(lab, 'refs/heads/' + ticketBranch('COLL-DIR'))
    expect(!registered(lab, sentinelDirectory))
    const created = createWorkspace(lab, 'COLL-REG', base)
    expect(created.ok)
    const registeredWorkspace = join(lab.worktreesDir, 'COLL-REG')
    writeFileSync(join(registeredWorkspace, 'existing.txt'), 'existing\n')
    const registrations = worktreeListing(lab)
    const primaryHead = gitText(lab, lab.repoDir, 'rev-parse', 'HEAD')
    const registeredAttempt = createWorkspace(lab, 'COLL-REG', base)
    expect(!registeredAttempt.ok && registeredAttempt.reason === 'workspace-registered')
    expect(readFileSync(join(registeredWorkspace, 'existing.txt'), 'utf8') === 'existing\n')
    expect(worktreeListing(lab) === registrations)
    expect(gitText(lab, lab.repoDir, 'rev-parse', 'HEAD') === primaryHead)
    const invalidAttempt = createWorkspace(lab, 'COLL-BASE', '0'.repeat(40))
    expect(!invalidAttempt.ok && invalidAttempt.reason === 'base-invalid')
    expect(!lstatSync(join(lab.worktreesDir, 'COLL-BASE'), { throwIfNoEntry: false }))
    expectRefAbsent(lab, 'refs/heads/' + ticketBranch('COLL-BASE'))
    expect(!registered(lab, join(lab.worktreesDir, 'COLL-BASE')))
    const malformedAttempt = createWorkspace(lab, 'COLL-FORMAT', 'not-a-commit')
    expect(!malformedAttempt.ok && malformedAttempt.reason === 'base-invalid')
    const tree = gitText(lab, lab.repoDir, 'rev-parse', 'HEAD^{tree}')
    const treeAttempt = createWorkspace(lab, 'COLL-TREE', tree)
    expect(!treeAttempt.ok && treeAttempt.reason === 'base-invalid')
    const traversalAttempt = createWorkspace(lab, '../escape', base)
    expect(!traversalAttempt.ok && traversalAttempt.reason === 'invalid-ticket')
    expect(!lstatSync(join(lab.root, 'escape'), { throwIfNoEntry: false }))
    return true
  } finally {
    disposeAll(state, [lab])
  }
}

function scenarioD(state) {
  let lab
  try {
    lab = state.makeLab()
    const ticket = 'SYNTH-D'
    const created = createWorkspace(lab, ticket, lab.base)
    expect(created.ok)
    const workspace = join(lab.worktreesDir, ticket)
    writeFileSync(join(workspace, 'tracked.txt'), 'recovered working change\n')
    writeFileSync(join(workspace, 'staged.txt'), 'recovered staged work\n')
    gitText(lab, workspace, 'add', '--', 'staged.txt')
    writeFileSync(join(workspace, 'untracked.txt'), 'recovered untracked work\n')
    const head = gitText(lab, workspace, 'rev-parse', 'HEAD')
    const files = {
      tracked: readFileSync(join(workspace, 'tracked.txt')),
      staged: readFileSync(join(workspace, 'staged.txt')),
      untracked: readFileSync(join(workspace, 'untracked.txt'))
    }
    const beforeChanges = readChanges(lab, workspace)
    expect(beforeChanges && beforeChanges.staged.length === 1 && beforeChanges.unstaged.length === 1 &&
      beforeChanges.untracked.length === 1)
    const discovered = discoverWorkspace(lab.root, ticket)
    expect(discovered.ok && discovered.found && discovered.exists && discovered.owned && discovered.registered)
    expect(discovered.branchAttached && discovered.branch === ticketBranch(ticket))
    expect(discovered.revision === head)
    expect(JSON.stringify(discovered.changes) === JSON.stringify(beforeChanges))
    expect(JSON.stringify(discovered.changes.staged) === JSON.stringify(['staged.txt']))
    expect(JSON.stringify(discovered.changes.unstaged) === JSON.stringify(['tracked.txt']))
    expect(JSON.stringify(discovered.changes.untracked) === JSON.stringify(['untracked.txt']))
    expect(lstatSync(workspace, { throwIfNoEntry: false })?.isDirectory())
    expect(gitText(lab, workspace, 'rev-parse', 'HEAD') === head)
    expect(Buffer.compare(readFileSync(join(workspace, 'tracked.txt')), files.tracked) === 0)
    expect(Buffer.compare(readFileSync(join(workspace, 'staged.txt')), files.staged) === 0)
    expect(Buffer.compare(readFileSync(join(workspace, 'untracked.txt')), files.untracked) === 0)
    expect(JSON.stringify(readChanges(lab, workspace)) === JSON.stringify(beforeChanges))
    expect(registered(lab, workspace, 'refs/heads/' + ticketBranch(ticket)))
    return true
  } finally {
    disposeAll(state, [lab])
  }
}

function scenarioE(state) {
  const labs = []
  let unsafeRefused = false
  let safeCleanup = false
  try {
    const lab = state.makeLab()
    labs.push(lab)
    function make(ticket) {
      const created = createWorkspace(lab, ticket, lab.base)
      expect(created.ok)
      return { ticket, workspace: join(lab.worktreesDir, ticket) }
    }
    function expectRefusal(item, reason, relativeFile, expectedBytes) {
      const branch = ticketBranch(item.ticket)
      const beforeHead = gitText(lab, item.workspace, 'rev-parse', 'HEAD')
      const beforeBranch = gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'refs/heads/' + branch)
      const beforeRegistrations = worktreeListing(lab)
      const result = cleanupWorkspace(lab, item.ticket)
      expect(result && !result.ok && result.reason === reason)
      expect(lstatSync(item.workspace, { throwIfNoEntry: false })?.isDirectory())
      expect(worktreeListing(lab) === beforeRegistrations)
      expect(gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'refs/heads/' + branch) === beforeBranch)
      expect(gitText(lab, item.workspace, 'rev-parse', 'HEAD') === beforeHead)
      if (relativeFile) {
        expect(Buffer.compare(readFileSync(join(item.workspace, relativeFile)), expectedBytes) === 0)
      }
    }
    {
      const item = make('SYNTH-E1')
      const bytes = Buffer.from('staged value\n')
      writeFileSync(join(item.workspace, 'staged-new.txt'), bytes)
      gitText(lab, item.workspace, 'add', '--', 'staged-new.txt')
      expectRefusal(item, 'staged-changes', 'staged-new.txt', bytes)
    }
    {
      const item = make('SYNTH-E2')
      const bytes = Buffer.from('unstaged value\n')
      writeFileSync(join(item.workspace, 'tracked.txt'), bytes)
      expectRefusal(item, 'unstaged-changes', 'tracked.txt', bytes)
    }
    {
      const item = make('SYNTH-E3')
      const bytes = Buffer.from('untracked value\n')
      writeFileSync(join(item.workspace, 'untracked.txt'), bytes)
      expectRefusal(item, 'untracked-files', 'untracked.txt', bytes)
    }
    {
      const item = make('SYNTH-E4')
      const bytes = Buffer.from('ignored valuable work\n')
      writeFileSync(join(item.workspace, 'ignored.log'), bytes)
      const info = inspectWorkspace(lab, item.ticket)
      expect(info.ok && info.changes.ignored.includes('ignored.log'))
      expectRefusal(item, 'ignored-files', 'ignored.log', bytes)
    }
    {
      const item = make('SYNTH-E5')
      const bytes = Buffer.from('committed work\n')
      writeFileSync(join(item.workspace, 'tracked.txt'), bytes)
      gitText(lab, item.workspace, 'add', '--', 'tracked.txt')
      gitText(lab, item.workspace, 'commit', '-q', '-m', 'synthetic unintegrated work')
      const commit = gitText(lab, item.workspace, 'rev-parse', 'HEAD')
      expect(commit !== lab.base)
      expect(gitText(lab, item.workspace, 'status', '--porcelain=v1') === '')
      expectRefusal(item, 'unintegrated-commits', 'tracked.txt', bytes)
      expect(gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'refs/heads/' + ticketBranch(item.ticket)) === commit)
    }
    {
      const item = make('SYNTH-E6')
      gitText(lab, item.workspace, 'checkout', '-q', '-b', 'other/E6')
      expectRefusal(item, 'branch-mismatch')
      expect(gitText(lab, item.workspace, 'symbolic-ref', '--short', 'HEAD') === 'other/E6')
    }
    {
      const item = make('SYNTH-E7')
      const tree = gitText(lab, item.workspace, 'rev-parse', 'HEAD^{tree}')
      const unrelated = gitText(lab, item.workspace, 'commit-tree', tree, '-m', 'unrelated root')
      gitText(lab, item.workspace, 'update-ref', 'refs/heads/' + ticketBranch(item.ticket), unrelated)
      expect(gitText(lab, item.workspace, 'rev-parse', 'HEAD') === unrelated)
      expectRefusal(item, 'revision-mismatch')
    }
    {
      const foreign = state.makeLab()
      labs.push(foreign)
      const ticket = 'SYNTH-E8'
      const target = join(lab.worktreesDir, ticket)
      const added = runGit(foreign, foreign.repoDir, ['worktree', 'add', '-b', ticketBranch(ticket), target, foreign.base])
      expect(added.ok)
      writeFileSync(join(target, 'foreign-sentinel.txt'), 'foreign work\n')
      const foreignRegistrations = worktreeListing(foreign)
      const labRegistrations = worktreeListing(lab)
      const foreignAttempt = cleanupWorkspace(lab, ticket)
      expect(!foreignAttempt.ok && foreignAttempt.reason === 'ownership')
      expect(readFileSync(join(target, 'foreign-sentinel.txt'), 'utf8') === 'foreign work\n')
      expect(worktreeListing(foreign) === foreignRegistrations)
      expect(worktreeListing(lab) === labRegistrations)
    }
    unsafeRefused = true
    {
      const item = make('SYNTH-E9')
      const primaryHead = gitText(lab, lab.repoDir, 'rev-parse', 'HEAD')
      const primaryStatus = gitText(lab, lab.repoDir, 'status', '--porcelain=v1')
      const result = cleanupWorkspace(lab, item.ticket)
      expect(result.ok)
      expect(!lstatSync(item.workspace, { throwIfNoEntry: false }))
      expect(!registered(lab, item.workspace))
      expect(parseWorktrees(worktreeListing(lab))
        .every(record => record.branch !== 'refs/heads/' + ticketBranch(item.ticket)))
      expect(gitText(lab, lab.repoDir, 'rev-parse', '--verify', 'refs/heads/' + ticketBranch(item.ticket)) === lab.base)
      expect(gitText(lab, lab.repoDir, 'rev-parse', 'HEAD') === primaryHead)
      expect(gitText(lab, lab.repoDir, 'status', '--porcelain=v1') === primaryStatus)
      safeCleanup = true
    }
    return { unsafeRefused, safeCleanup }
  } catch (error) {
    if (error && error.teardownFailed) state.teardown = false
    return { unsafeRefused, safeCleanup }
  } finally {
    disposeAll(state, labs)
  }
}

function scenarioF(state) {
  const labs = []
  let passed = false
  try {
    const lab = state.makeLab()
    labs.push(lab)
    expect(createWorkspace(lab, 'SYNTH-KEEP', lab.base).ok)
    const keepWorkspace = join(lab.worktreesDir, 'SYNTH-KEEP')
    writeFileSync(join(keepWorkspace, 'tracked.txt'), 'keep working\n')
    const keepHead = gitText(lab, keepWorkspace, 'rev-parse', 'HEAD')
    const keepBytes = readFileSync(join(keepWorkspace, 'tracked.txt'))
    expect(createWorkspace(lab, 'SYNTH-MISSING', lab.base).ok)
    const missingWorkspace = join(lab.worktreesDir, 'SYNTH-MISSING')
    rmSync(missingWorkspace, { recursive: true })
    const missingInfo = inspectWorkspace(lab, 'SYNTH-MISSING')
    expect(missingInfo.ok && missingInfo.found && missingInfo.registered && !missingInfo.exists && !missingInfo.owned)
    expect(registered(lab, missingWorkspace))
    const missingCleanup = cleanupWorkspace(lab, 'SYNTH-MISSING')
    expect(!missingCleanup.ok && missingCleanup.reason === 'workspace-unavailable')
    expect(registered(lab, missingWorkspace))
    const invalidBase = createWorkspace(lab, 'SYNTH-BADBASE', '0'.repeat(40))
    expect(!invalidBase.ok && invalidBase.reason === 'base-invalid')
    expect(!lstatSync(join(lab.worktreesDir, 'SYNTH-BADBASE'), { throwIfNoEntry: false }))
    const partialWorkspace = join(lab.worktreesDir, 'SYNTH-PARTIAL')
    mkdirSync(partialWorkspace)
    writeFileSync(join(partialWorkspace, 'partial.txt'), 'partial work\n')
    const partialCreate = createWorkspace(lab, 'SYNTH-PARTIAL', lab.base)
    expect(!partialCreate.ok && partialCreate.reason === 'directory-exists')
    expect(readFileSync(join(partialWorkspace, 'partial.txt'), 'utf8') === 'partial work\n')
    const partialCleanup = cleanupWorkspace(lab, 'SYNTH-PARTIAL')
    expect(!partialCleanup.ok && partialCleanup.reason === 'ownership')
    expect(readFileSync(join(partialWorkspace, 'partial.txt'), 'utf8') === 'partial work\n')
    const lockedTicket = 'SYNTH-LOCKED'
    const lockFile = join(lab.repoDir, '.git', 'refs', 'heads', 'ticket', lockedTicket + '.lock')
    mkdirSync(dirname(lockFile), { recursive: true })
    writeFileSync(lockFile, 'synthetic lock\n')
    const lockedCreate = createWorkspace(lab, lockedTicket, lab.base)
    expect(!lockedCreate.ok && lockedCreate.reason === 'git-failed' && lockedCreate.uncertain === true)
    expect(readFileSync(lockFile, 'utf8') === 'synthetic lock\n')
    expect(lstatSync(keepWorkspace, { throwIfNoEntry: false })?.isDirectory())
    expect(Buffer.compare(readFileSync(join(keepWorkspace, 'tracked.txt')), keepBytes) === 0)
    expect(gitText(lab, keepWorkspace, 'rev-parse', 'HEAD') === keepHead)
    expect(registered(lab, keepWorkspace, 'refs/heads/' + ticketBranch('SYNTH-KEEP')))
    const discovered = discoverWorkspace(lab.root, 'SYNTH-KEEP')
    expect(discovered.ok && discovered.found && discovered.owned && discovered.exists)
    passed = true
    return passed
  } catch (error) {
    if (error && error.teardownFailed) state.teardown = false
    return false
  } finally {
    disposeAll(state, labs)
  }
}

function blankReport(reason) {
  const scenarios = {}
  for (const id of scenarioIds) scenarios[id] = 'blocked'
  return {
    version,
    status: 'blocked',
    reason,
    scenarios,
    isolation: false,
    developerWorkPreserved: false,
    collisionRefusal: false,
    interruptedRecovery: false,
    unsafeCleanupRefused: false,
    safeCleanup: false,
    fixtureTeardown: false
  }
}

export function runDemo() {
  if (arguments.length) return blankReport('arguments')
  const report = blankReport(null)
  if (process.versions.node.split('.')[0] !== '24') {
    report.reason = 'node-version'
    return report
  }
  const activeRoots = new Set()
  const state = { teardown: true, activeRoots, makeLab: () => initializeLab(activeRoots) }
  let probe
  try {
    probe = state.makeLab()
  } catch (error) {
    report.reason = (error && error.teardownFailed) || activeRoots.size ? 'lab-setup-teardown-failed' : 'lab-setup'
    return report
  }
  disposeAll(state, [probe])
  if (!state.teardown) {
    report.reason = 'teardown-unavailable'
    return report
  }
  const outcomes = {}
  function attempt(fn) {
    try {
      return fn(state)
    } catch (error) {
      if (error && error.teardownFailed) state.teardown = false
      return false
    }
  }
  outcomes[scenarioIds[0]] = attempt(scenarioA) === true
  outcomes[scenarioIds[1]] = attempt(scenarioB) === true
  outcomes[scenarioIds[2]] = attempt(scenarioC) === true
  outcomes[scenarioIds[3]] = attempt(scenarioD) === true
  let cleanupOutcome
  try {
    cleanupOutcome = scenarioE(state)
  } catch (error) {
    if (error && error.teardownFailed) state.teardown = false
    cleanupOutcome = { unsafeRefused: false, safeCleanup: false }
  }
  outcomes[scenarioIds[4]] = Boolean(cleanupOutcome && cleanupOutcome.unsafeRefused && cleanupOutcome.safeCleanup)
  outcomes[scenarioIds[5]] = attempt(scenarioF) === true
  report.scenarios = Object.fromEntries(scenarioIds.map(id => [id, outcomes[id] ? 'pass' : 'fail']))
  report.isolation = outcomes[scenarioIds[0]]
  report.developerWorkPreserved = outcomes[scenarioIds[1]]
  report.collisionRefusal = outcomes[scenarioIds[2]]
  report.interruptedRecovery = outcomes[scenarioIds[3]]
  report.unsafeCleanupRefused = Boolean(cleanupOutcome && cleanupOutcome.unsafeRefused)
  report.safeCleanup = Boolean(cleanupOutcome && cleanupOutcome.safeCleanup)
  const teardownOk = state.teardown && activeRoots.size === 0
  report.fixtureTeardown = teardownOk
  const scenariosPass = scenarioIds.every(id => outcomes[id])
  if (scenariosPass && teardownOk) {
    report.status = 'pass'
    report.reason = null
  } else {
    report.status = 'fail'
    report.reason = !scenariosPass && !teardownOk ? 'assertion-and-teardown-failed'
      : !scenariosPass ? 'assertion-failed' : 'fixture-teardown-failed'
  }
  return report
}

let invoked = ''
try {
  invoked = process.argv[1] ? pathToFileURL(realpathSync(resolve(process.argv[1]))).href : ''
} catch {
  // Non-file invocation modes (for example stdin or eval) do not run the CLI.
}
if (invoked === import.meta.url) {
  let report
  try {
    report = process.argv.length > 2 ? blankReport('arguments') : runDemo()
  } catch {
    report = blankReport('unexpected')
  }
  console.log(JSON.stringify(report))
  process.exitCode = report.status === 'pass' ? 0 : report.status === 'fail' ? 1 : 2
}
