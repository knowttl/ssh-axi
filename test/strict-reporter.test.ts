import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { allowedSkips, findViolations, type TestEvent } from '../scripts/strict-test-reporter.ts'

const reporter = new URL('../scripts/strict-test-reporter.ts', import.meta.url).pathname
const artium = allowedSkips[0]!
const pass = (data: TestEvent['data']): TestEvent => ({ type: 'test:pass', data: { file: '/repo/test/a.test.ts', name: 'case', nesting: 0, ...data } })

test('the only allowed skip is the named Artium journey', () => {
  assert.equal(allowedSkips.length, 1)
  assert.match(artium.file, /\/test\/artium\.test\.ts$/)
})

test('clean results have no violations', () => {
  assert.deepEqual(findViolations([pass({}), pass({ skip: false }), pass({ todo: false })]), [])
})

test('skip, todo and only are rejected', () => {
  assert.equal(findViolations([pass({ skip: true })]).length, 1)
  assert.equal(findViolations([pass({ skip: 'reason' })]).length, 1)
  assert.equal(findViolations([pass({ todo: true })]).length, 1)
  assert.equal(findViolations([pass({ todo: 'later' })]).length, 1)
  assert.equal(findViolations([{ type: 'test:fail', data: { file: '/repo/test/a.test.ts', name: 'case', nesting: 0, skip: true } }]).length, 1)
  assert.equal(findViolations([{ type: 'test:diagnostic', data: { file: '/repo/test/a.test.ts', message: "'only' and 'runOnly' require the --test-only command-line option." } }]).length, 1)
})

test('the Artium journey is allowed by exact file and name only', () => {
  assert.deepEqual(findViolations([pass({ ...artium, skip: 'Opt in' })]), [])
  assert.equal(findViolations([pass({ ...artium, name: `${artium.name} extra`, skip: true })]).length, 1)
  assert.equal(findViolations([pass({ ...artium, file: '/repo/test/other.test.ts', skip: true })]).length, 1)
  assert.equal(findViolations([pass({ ...artium, nesting: 1, skip: true })]).length, 1)
  assert.equal(findViolations([pass({ ...artium, todo: true })]).length, 1)
})

test('allowing the Artium journey does not allow additional skips', () => {
  const violations = findViolations([pass({ ...artium, skip: true }), pass({ name: 'flooding peer', skip: true })])
  assert.equal(violations.length, 1)
  assert.match(violations[0]!, /flooding peer/)
})

const runFixture = (source: string) => {
  const directory = mkdtempSync(join(tmpdir(), 'strict-reporter-'))
  try {
    const paths = [join(directory, 'fixture.test.ts')]
    for (const path of paths) writeFileSync(path, source)
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env
    return spawnSync(process.execPath, ['--test', '--test-reporter', reporter, '--test-reporter-destination', 'stderr', ...paths], { encoding: 'utf8', env })
  } finally { rmSync(directory, { recursive: true, force: true }) }
}

for (const [label, source, pattern] of [
  ['test.skip', "import { test } from 'node:test'\ntest.skip('seeded', () => {})\n", /skipped test:.*seeded/],
  ['skip option', "import { test } from 'node:test'\ntest('seeded', { skip: 'x' }, () => {})\n", /skipped test:.*seeded/],
  ['t.skip()', "import { test } from 'node:test'\ntest('seeded', t => { t.skip() })\n", /skipped test:.*seeded/],
  ['skipped describe', "import { describe, it } from 'node:test'\ndescribe('seeded', { skip: true }, () => { it('inner', () => {}) })\n", /skipped test:.*seeded/],
  ['test.todo', "import { test } from 'node:test'\ntest.todo('seeded')\n", /todo test:.*seeded/],
  ['todo option', "import { test } from 'node:test'\ntest('seeded', { todo: true }, () => {})\n", /todo test:.*seeded/],
  ['test.only', "import { test } from 'node:test'\ntest.only('seeded', () => {})\n", /focused \(only\) test/],
] as const) {
  test(`node --test exits non-zero for ${label}`, () => {
    const result = runFixture(source)
    assert.notEqual(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stderr, pattern)
  })
}

test('node --test exits zero for clean tests', () => {
  const result = runFixture("import { test } from 'node:test'\ntest('clean', () => {})\n")
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

test('the real Artium journey file passes while its fixture is not configured', () => {
  const { NODE_TEST_CONTEXT: _context, ARTIUM_FIXTURE_ROOT: _root, ...env } = process.env
  const result = spawnSync(process.execPath, ['--test', '--test-reporter', reporter, '--test-reporter-destination', 'stderr', artium.file], { encoding: 'utf8', env })
  assert.equal(result.status, 0, result.stdout + result.stderr)
})
