import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../tools/dev-auto/verify.mjs', import.meta.url))
const target = 'docs/example.md'
const testFile = 'tests/studio/glb.test.mjs'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'verify fixture-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(cwd, 'absent') }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key]
  function git(...args) {
    const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trimEnd()
  }
  function write(path, data) {
    mkdirSync(join(cwd, dirname(path)), { recursive: true })
    writeFileSync(join(cwd, path), data)
  }
  git('init', '-q')
  git('config', 'user.name', 'Synthetic')
  git('config', 'user.email', 'test@example.invalid')
  git('remote', 'add', 'origin', 'https://github.com/Unsupervised-Hadeda/photohuman-HoM.git')
  for (const name of ['glb', 'glb-stats', 'glb-morph-audit']) {
    write('tests/studio/' + name + '.test.mjs', "import test from 'node:test'\ntest('ok', () => {})\n")
  }
  for (const path of ['src/studio/glb.js', 'tools/glb-stats.mjs', 'tools/glb-morph-audit.mjs']) write(path, '')
  write(target, 'original\n')
  git('add', '.')
  git('commit', '-qm', 'fixture')
  const base = git('rev-parse', 'HEAD')
  function check(exit, reason, paths = [], revision = base) {
    const args = [cli, '--base', revision, ...paths.flatMap(path => ['--allow', path])]
    const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' })
    assert.equal(result.stderr, '')
    assert.doesNotMatch(result.stdout, /SECRET/)
    assert.equal(result.status, exit, result.stdout)
    const report = JSON.parse(result.stdout)
    assert.equal(report.reason, reason)
    assert.equal(report.status, ['pass', 'fail', 'blocked'][exit])
    return report
  }
  return { cwd, git, write, check, base, env }
}

test('reports each layer independently, deterministically and without altering work', t => {
  const { cwd, git, write, check, base } = fixture(t)
  write(target, 'committed\n')
  git('commit', '-qam', 'change')
  write(target, 'staged\n')
  git('add', target)
  write(target, 'original\n')
  write('docs/new.md', 'new\n')
  const snapshot = () => [git('status', '--short', '-uall'), git('diff'), git('diff', '--cached'),
    readFileSync(join(cwd, 'docs/new.md'), 'utf8'), readFileSync(join(cwd, '.git/index'))]
  const before = snapshot()
  const verify = () => check(0, null, [target, 'docs/new.md'])
  const report = verify()
  assert.equal(report.base, base)
  assert.equal(report.head, git('rev-parse', 'HEAD'))
  assert.deepEqual(report.changes, { committed: [target], staged: [target], unstaged: [target], untracked: ['docs/new.md'] })
  assert.equal(report.studio.pass, 3)
  assert.deepEqual(verify(), report)
  assert.deepEqual(snapshot(), before)
})

test('blocks unexpected rename sources and untracked assets before running tests', t => {
  const { git, write, check } = fixture(t)
  git('mv', target, 'docs/new.md')
  write('SECRET.glb', 'SECRET')
  const result = check(1, 'scope', ['docs/new.md'])
  assert.equal(result.outOfScope, 2)
  assert.equal(result.studio, null)
  check(2, 'arguments', ['SECRET.glb'])
})

test('rejects invalid revisions, options, traversal and foreign origins', t => {
  const { git, check } = fixture(t)
  check(2, 'base', [], '0000000000000000000000000000000000000000')
  check(2, 'arguments', [], '--help')
  check(2, 'arguments', ['docs/../SECRET.md'])
  git('remote', 'set-url', 'origin', 'https://example.invalid/SECRET')
  check(2, 'repository')
})

test('checks staged whitespace even when corrected locally, plus new files', t => {
  const { git, write, check } = fixture(t)
  write(target, 'bad  \n')
  git('add', target)
  write(target, 'fixed\n')
  write('docs/new.md', 'bad \n')
  const report = check(1, 'whitespace', [target, 'docs/new.md'])
  assert.deepEqual(report.whitespace, [{ group: 'staged', path: target }, { group: 'untracked', path: 'docs/new.md' }])
  assert.equal(report.studio, null)
})

test('reports test failure without forwarding diagnostics and rejects skipped tests', t => {
  const { write, check } = fixture(t)
  write(testFile, "import test from 'node:test'\ntest('SECRET', () => { throw Error('SECRET') })\n")
  assert.equal(check(1, 'studio', [testFile]).studio.fail, 1)
  write(testFile, "import test from 'node:test'\ntest.skip('SECRET', () => {})\n")
  assert.equal(check(1, 'studio', [testFile]).studio.skipped, 1)
})

test('blocks missing required test inputs instead of running a partial suite', t => {
  const { git, check } = fixture(t)
  git('rm', testFile)
  const report = check(2, 'studio-unavailable', [testFile])
  assert.equal(report.studio, null)
})

test('local whitespace configuration cannot hide trailing spaces in a new file', t => {
  const { git, write, check } = fixture(t)
  git('config', 'core.whitespace', '-trailing-space')
  write('docs/new.md', 'bad  \n')
  assert.deepEqual(check(1, 'whitespace', ['docs/new.md']).whitespace,
    [{ group: 'untracked', path: 'docs/new.md' }])
})

test('attributes and injected Git config cannot suppress any layer of whitespace checks', t => {
  const { git, write, check, env } = fixture(t)
  write('.git/info/attributes', '*.md binary -whitespace\n')
  Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.whitespace', GIT_CONFIG_VALUE_0: '-trailing-space,-space-before-tab' })
  write(target, 'committed  \n')
  git('commit', '-qam', 'bad whitespace')
  write(target, ' \tstaged\n')
  git('add', target)
  write(target, 'working\n\n')
  write('docs/new.md', 'new  \r\n')
  assert.deepEqual(check(1, 'whitespace', [target, 'docs/new.md']).whitespace, [
    { group: 'committed', path: target }, { group: 'staged', path: target },
    { group: 'unstaged', path: target }, { group: 'untracked', path: 'docs/new.md' }
  ])
})

test('accepts clean CRLF text', t => {
  const { write, check } = fixture(t)
  write('docs/new.md', 'clean\r\n')
  check(0, null, ['docs/new.md'])
})

test('blocks hidden index entries before inventory', t => {
  const { git, write, check } = fixture(t)
  git('update-index', '--assume-unchanged', target)
  write(target, 'hidden\n')
  check(2, 'inventory')
  git('update-index', '--no-assume-unchanged', target)
  git('update-index', '--skip-worktree', target)
  check(2, 'inventory')
})

test('blocks an empty required test file', t => {
  const { write, check } = fixture(t)
  write(testFile, '')
  check(2, 'studio-unavailable', [testFile])
})

test('checks both sides of an approved staged rename and rejects a non-ancestor', t => {
  const { git, check } = fixture(t)
  git('mv', target, 'docs/new.md')
  assert.deepEqual(check(0, null, [target, 'docs/new.md']).changes.staged, [target, 'docs/new.md'])
  const unrelated = git('commit-tree', git('write-tree'), '-m', 'unrelated root')
  check(2, 'base', [], unrelated)
})
