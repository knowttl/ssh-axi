import { after, before, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

// These tests exercise scripts/netns.ts from outside the isolation it creates, so they are not in the isolated suite of scripts/test.ts.
const repository = join(import.meta.dirname, '..')
const cleanup: string[] = []
const previousUmask = process.umask(0o002)

after(() => {
  process.umask(previousUmask)
  for (const path of cleanup) rmSync(path, { recursive: true, force: true })
})

const scratch = (parent: string, prefix: string): string => {
  const path = mkdtempSync(join(parent, prefix))
  cleanup.push(path)
  return path
}

const hostFile = join(scratch('/tmp', 'ssh-axi-netns-host-'), 'unrelated.txt')
before(() => writeFileSync(hostFile, 'host'))

// A minimal checkout: the wrapper, a probe and the real profile permission code with ajv with its sibling dependencies.
const checkout = (parent: string): string => {
  const root = scratch(parent, 'ssh-axi-netns-checkout-')
  mkdirSync(join(root, 'scripts'))
  for (const file of ['scripts/netns.ts', 'scripts/netns.Dockerfile', 'package.json', 'axi-credential.schema.json']) cpSync(join(repository, file), join(root, file))
  for (const file of ['profile.js', 'errors.js']) cpSync(join(repository, 'dist', file), join(root, 'dist', file))
  const closure = dirname(realpathSync(join(repository, 'node_modules/ajv')))
  for (const name of readdirSync(closure)) cpSync(realpathSync(join(closure, name)), join(root, 'node_modules', name), { recursive: true })
  cpSync(join(repository, 'test/fixtures/netns-probe.mjs'), join(root, 'netns-probe.mjs'))
  writeFileSync(join(root, 'marker.txt'), 'checkout')
  return root
}

interface Probe {
  checkout: string, environment: string, temporary: string, mode: number, owner: boolean, entries: string[],
  ancestors: { directory: string, mode: number }[], hostMarkerVisible: boolean, interfaces: string[], network: string,
  protectedFile: string, readableSecret: string, writableParent: string
}

const probe = (t: TestContext, root: string, inheritedTemporary?: string): Probe | undefined => {
  const result = spawnSync('node', [join(root, 'scripts/netns.ts'), 'node', join(root, 'netns-probe.mjs'), hostFile], {
    encoding: 'utf8', env: { ...process.env, SSH_AXI_TEST_REQUIRE_NETNS: '1', ...(inheritedTemporary ? { TMPDIR: inheritedTemporary } : {}) },
  })
  if (result.status === 2 && process.env.SSH_AXI_TEST_REQUIRE_NETNS !== '1') return void t.skip(result.stderr.trim())
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout) as Probe
}

const cases: [string, string, boolean][] = [['outside /tmp', homedir(), false], ['under /tmp', '/tmp', true]]
for (const [name, parent, underTemporary] of cases) {
  test(`wrapper isolates a checkout ${name} with an inherited TMPDIR and umask 002`, t => {
    const root = checkout(parent)
    const observed = probe(t, root, scratch('/tmp', 'ssh-axi-netns-inherited-'))
    if (!observed) return

    assert.equal(observed.checkout, 'checkout')
    assert.equal(observed.environment, '/tmp')
    assert.equal(observed.temporary, '/tmp')
    assert.equal(observed.mode, 0o700)
    assert.equal(observed.owner, true)
    assert.deepEqual(observed.entries, underTemporary ? [root.split('/')[2]] : [])
    for (const { directory, mode } of observed.ancestors) assert.equal(mode & 0o022, 0, `${directory} must not be group or world writable`)
    assert.equal(observed.hostMarkerVisible, false)
    assert.deepEqual(observed.interfaces, ['lo'])
    assert.equal(observed.network, 'ENETUNREACH')
    assert.equal(observed.protectedFile, 'accepted')
    assert.equal(observed.readableSecret, 'CONFIG_INSECURE')
    assert.equal(observed.writableParent, 'CONFIG_INSECURE')
  })
}
