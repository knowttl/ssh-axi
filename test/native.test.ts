import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, mkdir, writeFile, chmod, symlink, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { decode } from '@toon-format/toon'
import { temporary, run, configuration, peer, privateKey, passphrase, digest } from './support.ts'
import matrix from './fixtures/host-auth.json' with { type: 'json' }
import { fork } from 'node:child_process'
import type { ExecutionResult } from '../dist/authenticate.js'
import { VERSION } from '../src/version.ts'
import { commands } from '../dist/arguments.js'

const scratch = await temporary()
const prefix = process.env.SSH_AXI_TEST_PREFIX!
const pnpm = process.env.npm_execpath!
const environment = { PATH: process.env.PATH, HOME: scratch.root, XDG_CONFIG_HOME: join(scratch.root, 'config'),
  TMPDIR: join(scratch.root, 'tmp'), TEST_PRIVATE_KEY: privateKey, TEST_PASSPHRASE: passphrase }
let executable: string
before(async () => {
  await mkdir(environment.TMPDIR, { mode: 0o700 })
  const first = await run(process.execPath, [pnpm, 'pack', '--pack-destination', scratch.root], process.env, resolve('.'))
  assert.equal(first.code, 0, first.stderr)
  const tarball = join(scratch.root, `knowttl-ssh-axi-${VERSION}.tgz`)
  const hash = digest(await readFile(tarball))
  const second = await run(process.execPath, [pnpm, 'pack', '--pack-destination', scratch.root], process.env, resolve('.'))
  assert.equal(second.code, 0, second.stderr)
  assert.equal(digest(await readFile(tarball)), hash, 'packing the same source must reproduce the artifact')
  executable = join(prefix, 'node_modules', '.bin', 'ssh-axi')
})
after(() => scratch.close())
const cli = (args: string[], extra: NodeJS.ProcessEnv = {}) => run(executable, args, { ...environment, ...extra })

for (const command of Object.keys(commands)) test(`installed help for ${command || 'home'} needs no configuration or arguments`, async () => {
  const result = await cli([...command.split(' ').filter(Boolean), '--help', '--json'], { SSH_AXI_CONFIG: '/unreadable/config' })
  assert.equal(result.code, 0, result.stdout + result.stderr)
  const help = JSON.parse(result.stdout)
  assert.equal(help.description, commands[command]!.description)
  assert.ok(help.examples.length >= 2)
  assert.match(help.flags, /--help/)
  if (command === 'exec') {
    assert.deepEqual(help.examples, [
      'ssh-axi exec <host> --command <text>',
      'ssh-axi exec <host> --command <text> --json',
    ])
  } else if (command.startsWith('execution ') || command.startsWith('connection ')) {
    assert.match(help.availability, /Managed \(Artium\) only/)
    assert.ok(help.examples.every((example: string) => example.startsWith('artium-axi ssh-axi ')))
  }
})

test('standalone execution management explains that Artium is required', async () => {
  for (const args of [['execution', 'list'], ['execution', 'show', 'fixture'], ['execution', 'cancel', 'fixture', '--confirm']]) {
    const result = await cli([...args, '--json'])
    assert.equal(result.code, 1, result.stdout)
    assert.equal(JSON.parse(result.stdout).error.code, 'HOSTED_REQUIRED')
  }
  const usage = await cli(['unknown', '--json'])
  assert.equal(usage.code, 2)
  const message: string = JSON.parse(usage.stdout).error.message
  assert.match(message, /^Use ssh-axi .*, or .* \(managed, Artium only\)\.$/)
  const listed = message.replace(/^Use ssh-axi | \(managed, Artium only\)\.$| <host>| --command <text>/g, '').split(/, or |, | and /)
    .flatMap(item => { const [group, verbs] = item.split(' '); return verbs ? verbs.split('/').map(verb => `${group} ${verb}`) : [group!] })
  assert.deepEqual(listed.sort(), Object.keys(commands).filter(Boolean).sort())
})

test('home view shortens bin only beneath the home directory', async () => {
  const root = await realpath(prefix)
  const bin = await realpath(join(prefix, 'node_modules', '@knowttl', 'ssh-axi', 'dist', 'main.js'))
  for (const [home, expected] of [[root, `~${bin.slice(root.length)}`], ['/', bin], [root.slice(0, -2), bin], ['/node_modules', bin]]) {
    const result = await cli(['--json'], { HOME: home })
    assert.equal(result.code, 0, result.stdout + result.stderr)
    assert.equal(JSON.parse(result.stdout).bin, expected, `HOME=${home}`)
  }
})

test('hosted exec help describes the requested command without selecting credentials', async () => {
  const child = fork(join(prefix, 'node_modules', '@knowttl', 'ssh-axi', 'dist', 'hosted.js'), ['exec', '--help', '--json'], {
    env: environment, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  let stdout = ''
  child.stdout!.on('data', chunk => { stdout += String(chunk) })
  const closed = new Promise<number | null>(resolve => child.once('close', resolve))
  child.send({ revision: 1, hosts: [] })
  assert.equal(await closed, 0, stdout)
  const help = JSON.parse(stdout)
  assert.equal(help.description, commands.exec!.description)
  assert.match(help.flags, /--command <value>/)
  assert.equal(help.defaults.timeout, '60s')
  assert.deepEqual(help.examples, [
    'artium-axi ssh-axi exec <host> --command <text> --confirm',
    'artium-axi ssh-axi exec <host> --command <text> --confirm --json',
  ])
})

test('installed version probes stay near the Node startup floor', async () => {
  const measure = async (command: string, args: string[]) => {
    const started = performance.now()
    const result = await run(command, args, environment)
    assert.equal(result.code, 0, result.stdout + result.stderr)
    return performance.now() - started
  }
  const floor = await measure(process.execPath, ['-e', 'console.log(1)'])
  for (const flag of ['--version', '-v', '-V']) {
    assert.equal((await cli([flag])).stdout, `${VERSION}\n`)
    assert.ok(await measure(executable, [flag]) < floor * 4 + 20, 'version must avoid loading the command graph')
  }
})

test('Linux protected-file credentials accept read-only keys and refuse redirected parents', async () => {
  const isolated = await temporary()
  const server = await peer()
  try {
    const secrets = join(isolated.root, 'secrets')
    await mkdir(secrets, { mode: 0o700 })
    const key = join(secrets, 'key')
    await writeFile(key, privateKey, { mode: 0o400 })
    const path = await configuration(isolated.root, { fixture: { ...server.profile, privateKey: { file: key } } })
    const accepted = await cli(['doctor', 'fixture', '--config', path, '--json'])
    assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr)
    const redirected = join(isolated.root, 'redirected')
    await symlink(secrets, redirected)
    await configuration(isolated.root, { fixture: { ...server.profile, privateKey: { file: join(redirected, 'key') } } })
    const refused = await cli(['doctor', 'fixture', '--config', path, '--json'])
    assert.equal(JSON.parse(refused.stdout).error.code, 'CONFIG_INSECURE')
    assert.equal(server.observations.transports, 1)
    await chmod(key, 0o600)
  } finally { await server.close(); await isolated.close() }
})

async function connectionWorker(profile: Parameters<typeof configuration>[1][string], extra: NodeJS.ProcessEnv = {}) {
  const privateHome = await temporary()
  await configuration(privateHome.root, { artium: profile })
  const child = fork(join(prefix, 'node_modules/@knowttl/ssh-axi/dist/connection-worker.js'), [], {
    execArgv: [], env: { HOME: privateHome.root, XDG_CONFIG_HOME: join(privateHome.root, 'config'),
      TEST_PRIVATE_KEY: privateKey, TEST_PASSPHRASE: passphrase, ...extra }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  let sequence = 0
  const request = (operation: string, settings?: unknown) => new Promise<{ ok: boolean, result: Partial<ExecutionResult>, error?: { code: string } }>(resolve => {
    child.once('message', value => resolve(value as never))
    child.send({ revision: 2, id: String(++sequence), operation, ...(settings ? { settings } : {}) })
  })
  return { request, close: async () => { if (child.connected) await request('close'); await exited; await privateHome.close() } }
}

test('installed connection workers reuse separate transports and close only their own transport', async () => {
  const identities: number[] = []
  const server = await peer(false, '127.0.0.1', 0, (_command, stream, _session, id) => {
    identities.push(id); stream.write('fresh process\n'); stream.exit(0); stream.end()
  })
  const alice = await connectionWorker(server.profile)
  const bob = await connectionWorker(server.profile)
  const settings = { command: 'fixture:fresh', timeout: 60, outputLimit: 65536 }
  try {
    assert.equal((await alice.request('open')).ok, true)
    assert.equal((await bob.request('open')).ok, true)
    assert.equal((await alice.request('exec', settings)).result.outcome, 'completed')
    assert.equal((await alice.request('exec', settings)).result.stdout?.text, 'fresh process\n')
    await bob.request('exec', settings)
    await alice.close()
    await bob.request('exec', settings)
    assert.deepEqual(identities, [1, 1, 2, 2])
    assert.equal(server.observations.transports, 2)
  } finally { await bob.close(); await alice.close(); await server.close() }
})

test('installed connection worker refuses commands when SSH_AXI_READ_ONLY is explicitly true', async () => {
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => { stream.exit(0); stream.end() })
  const worker = await connectionWorker(server.profile, { SSH_AXI_READ_ONLY: '1' })
  try {
    assert.equal((await worker.request('open')).ok, true)
    const refused = await worker.request('exec', { command: 'fixture:refused', timeout: 60, outputLimit: 65536 })
    assert.equal(refused.ok, false)
    assert.equal(refused.error?.code, 'READ_ONLY')
    assert.deepEqual(server.observations.commandBytes, [])
  } finally { await worker.close(); await server.close() }
})

test('installed connection worker protects secrets on a later command after idle reuse', async () => {
  const server = await peer(false, '127.0.0.1', 0, (command, stream) => {
    stream.write(command === 'fixture:later' ? Buffer.from(passphrase).toString('base64') : 'safe\n')
    stream.exit(0); stream.end()
  })
  const worker = await connectionWorker(server.profile)
  try {
    await worker.request('open')
    const settings = { command: 'fixture:first', timeout: 60, outputLimit: 65536 }
    assert.equal((await worker.request('exec', settings)).result.stdout?.text, 'safe\n')
    const result = await worker.request('exec', { ...settings, command: 'fixture:later' })
    assert.equal(result.result.stdout?.text, '')
    assert.equal(result.result.stdout?.withheld, true)
    assert.equal(result.result.outcome, 'failed')
    assert.equal(server.observations.transports, 1)
  } finally { await worker.close(); await server.close() }
})

test('an installed package discovers its offline empty state in both formats', async () => {
  const json = await cli(['host', 'list', '--json'])
  const toon = await cli(['host', 'list'])
  assert.equal(json.code, 0)
  assert.deepEqual(JSON.parse(json.stdout), decode(toon.stdout))
  assert.equal(JSON.parse(json.stdout).count, 0)
  assert.equal(JSON.parse(json.stdout).message, 'No configured hosts found.')
  assert.equal((await cli(['config', 'path', '--json'])).stdout,
    JSON.stringify({ path: join(environment.XDG_CONFIG_HOME, 'ssh-axi', 'config.json') }) + '\n')
})

test('unknown and internal flags fail before configuration is read', async () => {
  for (const flag of ['--unknown', '--private-key', '--host-key', '--user-id', '--worker', '--ipc', '--endpoint']) {
    const result = await cli(['doctor', 'fixture', flag, '--json'], { SSH_AXI_CONFIG: '/unreadable/config' })
    assert.equal(result.code, 2)
    assert.equal(JSON.parse(result.stdout).error.code, 'USAGE')
  }
})

test('host discovery opens no transport and hides secret and trust material', async () => {
  const server = await peer()
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    const listed = await cli(['host', 'list', '--config', path, '--json'])
    const shown = await cli(['host', 'show', 'fixture', '--config', path, '--json'])
    assert.equal(listed.code, 0)
    assert.deepEqual(JSON.parse(listed.stdout).hosts, [JSON.parse(shown.stdout).host])
    assert.equal(server.observations.transports, 0)
    assert.doesNotMatch(listed.stdout + shown.stdout, /TEST_PRIVATE_KEY|approvedHostKeys|CANARY/)
  } finally { await server.close(); await isolated.close() }
})

test('an explicit file profile ignores competing endpoint environment fields', async () => {
  const server = await peer()
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    const result = await cli(['auth', 'status', '--config', path, '--profile', 'fixture', '--json'], {
      SSH_AXI_ADDRESS: 'untrusted.invalid', SSH_AXI_PORT: 'invalid' })
    assert.equal(result.code, 0, result.stdout)
    assert.equal(JSON.parse(result.stdout).profile, 'fixture')
    assert.equal(server.observations.transports, 0)
    const partial = await cli(['auth', 'status', '--json'], { SSH_AXI_ADDRESS: '127.0.0.1' })
    assert.equal(partial.code, 1)
    assert.equal(JSON.parse(partial.stdout).error.code, 'CONFIG_INVALID')
  } finally { await server.close(); await isolated.close() }
})

test('inline secrets and unsafe secret files are refused without exposing values', async () => {
  const server = await peer()
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    await writeFile(path, JSON.stringify({ version: 1, profiles: { fixture: { ...server.profile, privateKey } } }))
    const inline = await cli(['doctor', 'fixture', '--config', path, '--json'])
    assert.equal(JSON.parse(inline.stdout).error.code, 'CONFIG_INVALID')
    const keyPath = join(isolated.root, 'key.pem')
    await writeFile(keyPath, privateKey, { mode: 0o644 })
    await configuration(isolated.root, { fixture: { ...server.profile, privateKey: { file: keyPath } } })
    const insecure = await cli(['doctor', 'fixture', '--config', path, '--json'])
    assert.equal(JSON.parse(insecure.stdout).error.code, 'CONFIG_INSECURE')
    assert.equal(server.observations.transports, 0)
    assert.doesNotMatch(inline.stdout + inline.stderr + insecure.stdout + insecure.stderr, /CANARY|PRIVATE KEY/)
  } finally { await server.close(); await isolated.close() }
})

test('native doctor selects a complete environment profile without a host argument', async () => {
  const server = await peer()
  try {
    const result = await cli(['doctor', '--json'], {
      SSH_AXI_ADDRESS: server.profile.address, SSH_AXI_PORT: String(server.profile.port), SSH_AXI_USERNAME: server.profile.username,
      SSH_AXI_APPROVED_HOST_KEYS: JSON.stringify(server.profile.approvedHostKeys), SSH_AXI_ALLOWED_ADDRESSES: JSON.stringify(server.profile.allowedAddresses),
      SSH_AXI_PRIVATE_KEY: privateKey, SSH_AXI_PASSPHRASE: passphrase })
    assert.equal(result.code, 0, result.stdout)
    assert.equal(JSON.parse(result.stdout).host, 'env')
    assert.equal(JSON.parse(result.stdout).authenticated, true)
    assert.equal(server.observations.commands, 0)
  } finally { await server.close() }
})

for (const fixture of matrix) test(`installed doctor: ${fixture.case}`, async () => {
  const server = await peer()
  const profile = structuredClone(server.profile)
  const extra: NodeJS.ProcessEnv = {}
  if (fixture.case === 'unknown-key' || fixture.case === 'changed-key') {
    profile.approvedHostKeys = ['ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDs']
  }
  if (fixture.case === 'disallowed-address') profile.allowedAddresses = ['192.0.2.1']
  if (fixture.case === 'missing-key') extra.TEST_PRIVATE_KEY = ''
  if (fixture.case === 'bad-passphrase') extra.TEST_PASSPHRASE = 'CANARY-wrong-passphrase'
  if (fixture.case === 'missing-passphrase') extra.TEST_PASSPHRASE = ''
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: profile })
    const result = await cli(['doctor', 'fixture', '--config', path, '--json'], extra)
    const value = JSON.parse(result.stdout)
    assert.equal(result.code, fixture.expected === 'authenticated' ? 0 : 1, result.stdout + result.stderr)
    if (fixture.expected === 'authenticated') assert.equal(value.authenticated, true)
    else assert.equal(value.error.code, fixture.expected, result.stdout)
    assert.equal(server.observations.auth > 0, fixture.credentialsSent)
    assert.equal(server.observations.channels, 0)
    assert.equal(server.observations.commands, 0)
    assert.equal(server.observations.closed, server.observations.transports)
    assert.deepEqual(await readdir(environment.TMPDIR), [])
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY|PRIVATE KEY|TEST_PRIVATE_KEY/)
  } finally { await server.close(); await isolated.close() }
})

test('installed exec sends the command without --confirm, preserves bytes and exit 7 and writes no journal', async () => {
  const command = `printf '%s' 'quoted " value' | cat > /never-created-by-local-shell; exit 7`
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => {
    stream.write('remote stdout\n'); stream.stderr.write('remote stderr\n'); stream.exit(7); stream.end()
  })
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    const result = await cli(['exec', 'fixture', '--command', command, '--config', path, '--json'], { XDG_STATE_HOME: isolated.root })
    assert.equal(result.code, 7, result.stdout + result.stderr)
    const value = JSON.parse(result.stdout)
    assert.equal(value.stdout.text, 'remote stdout\n')
    assert.equal(value.stderr.text, 'remote stderr\n')
    assert.equal(value.remoteExit, 7)
    assert.equal(value.outcome, 'failed')
    assert.deepEqual(server.observations.commandBytes, [command])
    await assert.rejects(readFile(join(isolated.root, 'ssh-axi', 'writes.log')), { code: 'ENOENT' })
  } finally { await server.close(); await isolated.close() }
})

test('installed invocation inventory labels every command that changes remote or connection state as a write', async () => {
  const inventory = JSON.parse(await readFile(join(prefix, 'node_modules', '@knowttl', 'ssh-axi', 'artium-invocations.json'), 'utf8')) as
    { commands: { command: string, effect: string }[] }
  const writes = inventory.commands.filter(entry => entry.effect === 'write').map(entry => entry.command).sort()
  assert.deepEqual(writes, ['connection close', 'connection open', 'connection set', 'exec', 'execution cancel'])
  assert.ok(inventory.commands.every(entry => entry.effect === 'read' || entry.effect === 'write'))
})

test('installed exec --sudo runs sudo -n and passes on the host sudo refusal', async () => {
  const server = await peer(false, '127.0.0.1', 0, (command, stream) => {
    if (command.includes('denied')) { stream.stderr.write('sudo: a password is required\n'); stream.exit(1) }
    else { stream.write('root\n'); stream.exit(0) }
    stream.end()
  })
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    const allowed = await cli(['exec', 'fixture', '--sudo', '--command', "id -un 'allowed'", '--config', path, '--json'])
    assert.equal(allowed.code, 0, allowed.stdout + allowed.stderr)
    const value = JSON.parse(allowed.stdout)
    assert.equal(value.sudo, true)
    assert.equal(value.stdout.text, 'root\n')
    const denied = await cli(['exec', 'fixture', '--sudo', '--command', 'denied', '--config', path, '--json'])
    assert.equal(denied.code, 1, denied.stdout + denied.stderr)
    const refusal = JSON.parse(denied.stdout)
    assert.equal(refusal.stderr.text, 'sudo: a password is required\n')
    assert.equal(refusal.remoteExit, 1)
    assert.equal(refusal.sudo, true)
    assert.deepEqual(server.observations.commandBytes, [
      String.raw`sudo -n -- /bin/sh -c 'id -un '\''allowed'\'''`,
      `sudo -n -- /bin/sh -c 'denied'`,
    ])
  } finally { await server.close(); await isolated.close() }
})

test('installed exec --sudo checks the command before shell quoting can change it', async () => {
  const secret = "CANARY-it's-protected"
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => { stream.exit(0); stream.end() },
    context => { if (context.method === 'password' && context.password === secret) context.accept(); else context.reject(['password']) })
  const isolated = await temporary()
  try {
    const { privateKey: _key, passphrase: _passphrase, ...rest } = server.profile
    const path = await configuration(isolated.root, { fixture: { ...rest, password: { env: 'TEST_PASSWORD' } } as typeof server.profile })
    for (const sudo of [[], ['--sudo']]) for (const [command, code] of [[`echo "${secret}"`, 'SECRET_IN_COMMAND'], ['', 'COMMAND_INVALID']] as const) {
      const result = await cli(['exec', 'fixture', ...sudo, '--command', command, '--config', path, '--json'], { TEST_PASSWORD: secret })
      assert.notEqual(result.code, 0, result.stdout)
      assert.equal(JSON.parse(result.stdout).error.code, code)
      assert.ok(!(result.stdout + result.stderr).includes(secret))
    }
    assert.deepEqual(server.observations.commandBytes, [])
  } finally { await server.close(); await isolated.close() }
})

test('installed exec refuses read-only before reading the credential, fits the default timeout and checks the quoted --sudo length', async () => {
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => { stream.exit(0); stream.end() })
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: { ...server.profile, maxTimeoutSeconds: 30 } })
    const exec = (args: string[], extra: NodeJS.ProcessEnv = {}) => cli(['exec', 'fixture', ...args, '--config', path, '--json'], extra)
    const refused = await exec(['--command', 'fixture:refused'], { SSH_AXI_READ_ONLY: '1', TEST_PRIVATE_KEY: '' })
    assert.equal(JSON.parse(refused.stdout).error.code, 'READ_ONLY')
    const defaulted = await exec(['--command', 'fixture:defaulted'])
    assert.equal(defaulted.code, 0, defaulted.stdout + defaulted.stderr)
    const quoted = await exec(['--sudo', '--command', "'".repeat(4100)])
    assert.equal(quoted.code, 2, quoted.stdout)
    assert.match(JSON.parse(quoted.stdout).error.message, /With --sudo the quoted command must fit in 16384 UTF-8 bytes\. This one needs 16424\./)
    assert.deepEqual(server.observations.commandBytes, ['fixture:defaulted'])
    assert.equal(server.observations.transports, 1)
  } finally { await server.close(); await isolated.close() }
})

test('installed exec caps --timeout at 600s unless the profile sets maxTimeoutSeconds', async () => {
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => { stream.exit(0); stream.end() })
  const isolated = await temporary()
  try {
    const capped = await configuration(isolated.root, { fixture: server.profile })
    const refused = await cli(['exec', 'fixture', '--timeout', '3600s', '--command', 'fixture:long', '--config', capped, '--json'])
    assert.equal(refused.code, 2, refused.stdout + refused.stderr)
    assert.equal(JSON.parse(refused.stdout).error.code, 'USAGE')
    assert.match(JSON.parse(refused.stdout).error.message, /1-600 seconds for this profile \(set maxTimeoutSeconds to change it\)/)
    assert.equal(server.observations.transports, 0)
    const raised = await configuration(isolated.root, { fixture: { ...server.profile, maxTimeoutSeconds: 3600 } })
    const accepted = await cli(['exec', 'fixture', '--timeout', '3600s', '--command', 'fixture:long', '--config', raised, '--json'])
    assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr)
    const beyond = await cli(['exec', 'fixture', '--timeout', '3601s', '--command', 'fixture:long', '--config', raised, '--json'])
    assert.equal(beyond.code, 2, beyond.stdout + beyond.stderr)
    assert.deepEqual(server.observations.commandBytes, ['fixture:long'])
  } finally { await server.close(); await isolated.close() }
})

test('native exec is open unless SSH_AXI_READ_ONLY is explicitly true', async () => {
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => { stream.exit(0); stream.end() })
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    const exec = (command: string, extra: NodeJS.ProcessEnv = {}) => cli(['exec', 'fixture', '--command', command, '--config', path, '--json'], extra)
    const open = [{}, { SSH_AXI_READ_ONLY: '' }, { SSH_AXI_READ_ONLY: '0' }, { SSH_AXI_READ_ONLY: 'false' }, { SSH_AXI_READ_ONLY: 'FALSE' }]
    for (const [index, extra] of open.entries()) {
      const result = await exec(`fixture:open-${index}`, extra)
      assert.equal(result.code, 0, result.stdout + result.stderr)
    }
    const compatible = await cli(['exec', 'fixture', '--command', 'fixture:confirmed', '--confirm', '--config', path, '--json'])
    assert.equal(compatible.code, 0, compatible.stdout + compatible.stderr)
    assert.deepEqual(server.observations.commandBytes, [...open.keys()].map(index => `fixture:open-${index}`).concat('fixture:confirmed'))
    assert.equal(server.observations.transports, 6)
    for (const value of ['1', 'true', 'TRUE']) {
      const refused = await exec('fixture:refused', { SSH_AXI_READ_ONLY: value })
      assert.equal(refused.code, 1, refused.stdout)
      assert.equal(JSON.parse(refused.stdout).error.code, 'READ_ONLY')
    }
    const invalid = await exec('fixture:refused', { SSH_AXI_READ_ONLY: 'yes' })
    assert.equal(JSON.parse(invalid.stdout).error.code, 'CONFIG_INVALID')
    assert.match(JSON.parse(invalid.stdout).error.message, /SSH_AXI_READ_ONLY must be 1, true, 0 or false/)
    assert.equal(server.observations.transports, 6)
  } finally { await server.close(); await isolated.close() }
})

test('secret command refusal occurs before transport', async () => {
  const server = await peer()
  const isolated = await temporary()
  try {
    const path = await configuration(isolated.root, { fixture: server.profile })
    for (const value of [passphrase, `user:${passphrase}`]) {
      const secret = await cli(['exec', 'fixture', '--config', path, '--json', '--command', `echo ${Buffer.from(value).toString('base64')}`])
      assert.deepEqual(JSON.parse(secret.stdout).error, {
        code: 'SECRET_IN_COMMAND',
        message: 'Command contains protected material. The command was not dispatched.',
      })
      assert.doesNotMatch(secret.stdout + secret.stderr, /CANARY/)
    }
    assert.equal(server.observations.transports, 0)
  } finally { await server.close(); await isolated.close() }
})

async function hostedExecution(profile: Parameters<typeof configuration>[1][string], command: string, extra: NodeJS.ProcessEnv = {}) {
  const privateHome = await temporary()
  try {
    await configuration(privateHome.root, { artium: profile })
    const child = fork(join(prefix, 'node_modules', '@knowttl', 'ssh-axi', 'dist', 'hosted.js'), ['exec', 'lab', '--confirm', '--json'], {
      execArgv: [], env: { HOME: privateHome.root, XDG_CONFIG_HOME: join(privateHome.root, 'config'),
        TEST_PRIVATE_KEY: privateKey, TEST_PASSPHRASE: passphrase, ...extra }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    let stdout = ''
    child.stdout!.on('data', chunk => { stdout += String(chunk) })
    const closed = new Promise<number | null>(resolve => child.once('close', resolve))
    child.send({ revision: 1, hosts: [{ id: 'lab', address: '127.0.0.1', port: 22, username: 'ordinary' }],
      execution: { command, timeout: 60, outputLimit: 65536 } })
    return { code: await closed, value: JSON.parse(stdout) }
  } finally { await privateHome.close() }
}

test('hosted execution sends the command and refuses it only when SSH_AXI_READ_ONLY is explicitly true', async () => {
  const server = await peer(false, '127.0.0.1', 0, (_command, stream) => { stream.write('hosted\n'); stream.exit(0); stream.end() })
  try {
    const sent = await hostedExecution(server.profile, 'fixture:hosted-write')
    assert.equal(sent.code, 0, JSON.stringify(sent.value))
    assert.equal(sent.value.stdout.text, 'hosted\n')
    assert.deepEqual(server.observations.commandBytes, ['fixture:hosted-write'])
    const refused = await hostedExecution(server.profile, 'fixture:refused', { SSH_AXI_READ_ONLY: 'true' })
    assert.equal(refused.code, 1)
    assert.equal(refused.value.error.code, 'READ_ONLY')
    assert.deepEqual(server.observations.commandBytes, ['fixture:hosted-write'])
    assert.equal(server.observations.transports, 1)
  } finally { await server.close() }
})
