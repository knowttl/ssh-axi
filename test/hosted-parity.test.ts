import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { parseArguments } from '../dist/arguments.js'
import { checkCommand } from '../dist/output.js'
import type { ExecutionSettings } from '../dist/authenticate.js'
import type { Profile } from '../dist/profile.js'
import { configuration, peer, temporary } from './support.ts'

// Artium keeps the access of ssh-axi 0.2.0 in hosted runs. The expected texts below are that release's.
const password = 'CANARY-hosted-password'
const shifted = Buffer.from(`user:${password}`).toString('base64')
const settings = { command: 'id', timeout: 5, outputLimit: 8192 }
const hosts = [{ id: 'lab', address: '127.0.0.1', port: 22, username: 'ordinary' }]
const invalidProfile = 'Invalid SSH profile; use the packaged credential schema. Secret fields require env or file references.'
const invalidSettings = 'Timeout must be 1-600 seconds and output limit 0-1048576 bytes.'

interface Reply { ok: boolean, result?: { outcome: string, stdout: { text: string, withheld: boolean } }, error?: { code: string, message: string } }

async function fixture(use: (context: { commands: string[], transports: () => number,
  hosted: (args: string[], context: object, profile?: Partial<Profile>) => Promise<{ code: number | null, value: any }>
  connection: (requests: { operation: string, settings?: Partial<ExecutionSettings> }[], profile?: Partial<Profile>) => Promise<Reply[]> }) => Promise<void>) {
  const server = await peer(false, '127.0.0.1', 0, (command, stream) => {
    const reply = () => { stream.write(command.includes('print-shifted') ? shifted : 'ok'); stream.exit(0); stream.end() }
    const markers = /^sudo -S -k -p (\S+) -- \/bin\/sh -c 'printf %s (\S+);/.exec(command)
    if (!markers) { reply(); return }
    stream.resume()
    stream.on('end', () => { stream.write(markers[2]!); reply() })
    stream.stderr.write(markers[1]!)
  }, context => {
    if (context.method === 'password' && context.password === password) context.accept()
    else context.reject()
  })
  const isolated = await temporary()
  const { privateKey: _key, passphrase: _phrase, ...host } = server.profile
  const start = async (module: string, args: string[], changes: Partial<Profile>) => fork(new URL(`../dist/${module}`, import.meta.url), args, { execArgv: [],
    env: { SSH_AXI_CONFIG: await configuration(isolated.root, { artium: { ...host, password: { env: 'TEST_HOSTED_PASSWORD' }, ...changes } }), TEST_HOSTED_PASSWORD: password },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  try {
    await use({ commands: server.observations.commandBytes, transports: () => server.observations.transports,
      async hosted(args, context, profile = {}) {
        const child = await start('hosted.js', [...args, '--json'], profile)
        let output = ''
        child.stdout!.on('data', bytes => { output += String(bytes) })
        child.send({ revision: 1, hosts, ...context })
        const [code] = await once(child, 'close')
        return { code, value: JSON.parse(output) }
      },
      async connection(requests, profile = {}) {
        const child = await start('connection-worker.js', [], profile)
        try {
          const replies: Reply[] = []
          for (const request of requests) {
            const response = once(child, 'message')
            child.send({ revision: 2, id: '1', ...request, ...(request.settings ? { settings: { ...settings, ...request.settings } } : {}) })
            replies.push((await response)[0] as Reply)
          }
          return replies
        } finally { child.kill('SIGKILL') }
      } })
  } finally { await server.close(); await isolated.close() }
}

test('hosted profiles refuse maxTimeoutSeconds as an unknown field before any transport opens', async () => {
  await fixture(async ({ hosted, connection, transports }) => {
    for (const maxTimeoutSeconds of [30, 3600]) {
      for (const context of [{}, { execution: settings }]) {
        const result = await hosted(context.execution ? ['exec', 'lab'] : ['doctor', 'lab'], context, { maxTimeoutSeconds })
        assert.deepEqual(result, { code: 1, value: { error: { code: 'CONFIG_INVALID', message: invalidProfile } } })
      }
      assert.deepEqual((await connection([{ operation: 'open' }], { maxTimeoutSeconds }))[0]!.error, { code: 'CONFIG_INVALID', message: invalidProfile })
    }
    assert.equal(transports(), 0)
  })
})

test('hosted executions keep the 600 second ceiling', async () => {
  await fixture(async ({ hosted, connection, commands }) => {
    for (const timeout of [601, 86400]) {
      const result = await hosted(['exec', 'lab'], { execution: { ...settings, timeout } })
      assert.deepEqual(result.value, { error: { code: 'USAGE', message: invalidSettings } })
      const [, reply] = await connection([{ operation: 'open' }, { operation: 'exec', settings: { timeout } }])
      assert.deepEqual(reply!.error, { code: 'USAGE', message: invalidSettings })
    }
    assert.deepEqual(commands, [])
    assert.equal((await hosted(['exec', 'lab'], { execution: { ...settings, timeout: 600 } })).value.outcome, 'completed')
    assert.deepEqual(commands, ['id'])
  })
})

test('the parser Artium imports keeps the 600 second ceiling without any hosted marker', () => {
  const parse = (timeout: string) => parseArguments(['exec', 'lab', '--command', 'id', '--timeout', timeout])
  assert.equal(parse('600s').timeout, 600)
  for (const timeout of ['601s', '3600', '86400s']) {
    assert.throws(() => parse(timeout), { code: 'USAGE', message: 'Use --timeout 1s-600s and --output-limit 0-1048576 (bytes).' })
  }
})

test('password sudo sends the command line that existing sudoers rules match', async () => {
  await fixture(async ({ hosted, connection, commands }) => {
    const command = "printf '%s' \"$1\"\nid"
    await hosted(['exec', 'lab'], { execution: { ...settings, command, sudoPassword: true } })
    await connection([{ operation: 'open' }, { operation: 'exec', settings: { command, sudoPassword: true } }])
    assert.equal(commands.length, 2)
    for (const sent of commands) {
      const [, prompt, success] = /^sudo -S -k -p (\S+) -- \/bin\/sh -c 'printf %s (\S+);/.exec(sent)!
      assert.equal(sent, `sudo -S -k -p ${prompt} -- /bin/sh -c 'printf %s ${success}; exec </dev/null; printf '\\''%s'\\'' "$1"\nid'`)
    }
  })
})

test('hosted commands with shifted base64 are sent as before while such output stays withheld', async () => {
  await fixture(async ({ hosted, connection, commands }) => {
    const command = `echo ${shifted}`
    assert.doesNotThrow(() => checkCommand(command, [password]))
    assert.throws(() => checkCommand(`echo ${Buffer.from(password).toString('base64')}`, [password]), { code: 'SECRET_IN_COMMAND' })
    assert.equal((await hosted(['exec', 'lab'], { execution: { ...settings, command } })).value.outcome, 'completed')
    const replies = await connection([{ operation: 'open' }, { operation: 'exec', settings: { command } }, { operation: 'exec', settings: { command: 'print-shifted' } }])
    assert.equal(replies[1]!.result!.outcome, 'completed')
    assert.deepEqual(commands, [command, command, 'print-shifted'])
    const oneShot = await hosted(['exec', 'lab'], { execution: { ...settings, command: 'print-shifted' } })
    for (const result of [replies[2]!.result!, oneShot.value]) {
      assert.equal(result.outcome, 'failed')
      assert.equal(result.stdout.withheld, true)
      assert.equal(result.stdout.text, '')
    }
  })
})

test('hosted exec help offers no profile setting that Artium refuses', async () => {
  await fixture(async ({ hosted }) => {
    const { code, value } = await hosted(['exec', 'lab', '--help'], {})
    assert.equal(code, 0)
    assert.deepEqual(value.defaults, { timeout: '60s', outputLimit: '65536 bytes', detach: false, sudo: false })
    assert.ok(!JSON.stringify(value).includes('maxTimeoutSeconds'))
  })
})
