import { spawnSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const tests = ['glb', 'glb-stats', 'glb-morph-audit'].map(name => 'tests/studio/' + name + '.test.mjs')
const inputs = [...tests, 'src/studio/glb.js', 'tools/glb-stats.mjs', 'tools/glb-morph-audit.mjs']
const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
  GIT_LITERAL_PATHSPECS: '1', GIT_NO_REPLACE_OBJECTS: '1' }
for (const key of Object.keys(env)) {
  if (/^(NODE_OPTIONS|NODE_TEST_CONTEXT|NODE_V8_COVERAGE|GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_COMMON_DIR)$/i.test(key)) delete env[key]
}

function run(command, args, cwd = process.cwd(), environment = env, encoding = 'utf8') {
  const result = spawnSync(command, args, { cwd, env: environment, encoding, windowsHide: true,
    timeout: 60000, maxBuffer: 8 * 1024 * 1024 })
  if (result.error || result.status === null) throw Error()
  return result
}

function gitResult(...args) {
  return run('git', ['-c', 'core.fsmonitor=false', ...args])
}

function git(...args) {
  const result = gitResult(...args)
  if (result.status !== 0) throw Error()
  return result.stdout.trimEnd()
}

function parse(args) {
  let base
  const allowed = new Set()
  for (let i = 0; i < args.length; i += 2) {
    const value = args[i + 1]
    if (!value) throw Error()
    if (args[i] === '--base' && !base && /^[a-f0-9]{7,40}$/i.test(value)) base = value
    else if (args[i] === '--allow' && /^(?:(?:docs|src|tests|tools)\/(?:[\w-]+\/)*[\w.-]+\.(?:m?js|md)|AGENTS\.md|README\.md|\.github\/copilot-instructions\.md)$/.test(value)) {
      allowed.add(value)
    } else throw Error()
  }
  if (!base) throw Error()
  return { base, allowed }
}

// Reject links in every component before reading an approved working file.
function regular(path) {
  let current = '.'
  for (const part of path.split('/')) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) return false
    if (stat.isSymbolicLink() || !(stat.isDirectory() || stat.isFile())) throw Error()
  }
  if (!lstatSync(current).isFile()) throw Error()
  return true
}

function temporary(action) {
  const root = realpathSync(resolve(tmpdir()))
  const rel = relative(process.cwd(), root)
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) throw Error()
  const dir = mkdtempSync(join(root, 'studio-verify-'))
  try {
    return action(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Compare snapshots outside the checkout. A command-line core.whitespace
// alone cannot override per-path whitespace attributes in the repository.
function whitespace(dir, diff, ranges, changes) {
  const isolated = Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/i.test(key)))
  Object.assign(isolated, { GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(dir, 'absent'), GIT_CEILING_DIRECTORIES: dirname(dir) })
  const issues = []
  function blob(id) {
    if (/^0+$/.test(id)) return Buffer.alloc(0)
    const result = run('git', ['cat-file', 'blob', id], process.cwd(), env, 'buffer')
    if (result.status !== 0) throw Error()
    return result.stdout
  }
  function snapshot(name, bytes) {
    if (bytes.includes(0)) throw Error()
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    writeFileSync(join(dir, name), text.replaceAll('\r\n', '\n'))
  }
  for (const [group, paths] of Object.entries(changes)) {
    for (const path of paths) {
      const exists = regular(path)
      let before = '0'
      let after
      if (group !== 'untracked') {
        const raw = git(...diff, '--raw', '--no-abbrev', '-z', ...ranges[group], '--', path)
        const match = /^:(?:100644|100755|000000) (?:100644|100755|000000) ([a-f0-9]+) ([a-f0-9]+) [AMD]\0/.exec(raw)
        if (!match || raw.slice(match[0].length) !== path + '\0') throw Error()
        before = match[1]
        after = match[2]
      }
      snapshot('before', blob(before))
      if (group === 'untracked' || group === 'unstaged') {
        if (!exists && group === 'untracked') throw Error()
        snapshot('after', exists ? readFileSync(path) : Buffer.alloc(0))
      } else snapshot('after', blob(after))
      const result = run('git', ['-c', 'core.attributesFile=' + join(dir, 'absent'),
        '-c', 'core.whitespace=blank-at-eol,blank-at-eof,space-before-tab',
        'diff', '--no-index', '--text', '--check', '--', 'before', 'after'], dir, isolated)
      if (result.status === 2 || result.status === 3) issues.push({ group, path })
      else if (result.status > 1 || result.stdout || result.stderr) throw Error()
    }
  }
  return issues
}

function studio() {
  return temporary(dir => {
    for (const path of inputs) {
      if (!regular(path)) throw Error()
      const target = join(dir, path)
      mkdirSync(dirname(target), { recursive: true })
      const source = readFileSync(path)
      if (tests.includes(path) && !source.toString('utf8').trim()) throw Error()
      writeFileSync(target, source)
    }
    const { status, stdout } = run(process.execPath, ['--test', '--test-reporter=tap', ...tests], dir)
    const counts = { exit: status }
    for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
      const match = stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\r?$', 'm'))
      if (!match) throw Error()
      counts[key] = Number(match[1])
    }
    return counts
  })
}

const report = { version: 1, status: 'blocked', studio: null }
function verify() {
  report.reason = 'arguments'
  const { base, allowed } = parse(process.argv.slice(2))
  report.reason = 'repository'
  if (git('rev-parse', '--is-inside-work-tree') !== 'true' || git('rev-parse', '--show-prefix')) throw Error()
  if (!/^https:\/\/github\.com\/Unsupervised-Hadeda\/photohuman-HoM(?:\.git)?$/.test(git('remote', 'get-url', 'origin'))) throw Error()
  report.head = git('rev-parse', '--verify', 'HEAD')
  report.reason = 'base'
  report.base = git('rev-parse', '--verify', base + '^{commit}')
  git('merge-base', '--is-ancestor', report.base, report.head)
  report.reason = 'inventory'
  if (git('ls-files', '-u') || git('ls-files', '-v', '-z').split('\0').some(entry => /^[a-zS] /.test(entry))) throw Error()
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=none']
  const ranges = { committed: [report.base, report.head], staged: ['--cached', report.head], unstaged: [] }
  const changes = {}
  const unexpected = new Set()
  function collect(group, names) {
    changes[group] = []
    for (const path of names.split('\0').filter(Boolean)) {
      if (allowed.has(path)) changes[group].push(path)
      else unexpected.add(path)
    }
    changes[group].sort()
  }
  for (const [group, range] of Object.entries(ranges)) collect(group, git(...diff, '--name-only', '-z', ...range, '--'))
  collect('untracked', git('ls-files', '--others', '--exclude-standard', '-z'))
  report.changes = changes
  report.outOfScope = unexpected.size
  if (unexpected.size) return 'scope'

  report.reason = 'whitespace-check'
  report.whitespace = temporary(dir => whitespace(dir, diff, ranges, changes))
  if (report.whitespace.length) return 'whitespace'
  report.reason = 'studio-unavailable'
  if (process.versions.node.split('.')[0] !== '24') throw Error()
  const counts = report.studio = studio()
  if (counts.exit || !counts.tests || counts.pass !== counts.tests || counts.fail || counts.cancelled || counts.skipped || counts.todo) return 'studio'
}

try {
  const failure = verify()
  report.status = failure ? 'fail' : 'pass'
  report.reason = failure ?? null
  process.exitCode = failure ? 1 : 0
} catch {
  // Never forward raw Git, filesystem or test diagnostics to the handover.
  process.exitCode = 2
}
console.log(JSON.stringify(report))
