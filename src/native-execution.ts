import { randomUUID } from 'node:crypto'
import { executeCommand } from './doctor.js'
import { assertWritable, profileSecrets, type Profile } from './profile.js'
import { checkCommand } from './output.js'
import { SshError } from './errors.js'
import { validateSettings } from './authenticate.js'
import { defaultMaxTimeout, type parseArguments } from './arguments.js'

export async function executeNative(host: string, profile: Profile, parsed: ReturnType<typeof parseArguments>) {
  if (parsed.values.detach || parsed.values['request-key'] || parsed.values.connection) throw new SshError('HOSTED_REQUIRED', 'This option requires a managed execution and matching host grants.')
  if (typeof parsed.values.command !== 'string') throw new SshError('USAGE', 'Use --command <text>.', 2)
  assertWritable()
  const timeout = parsed.values.timeout === undefined ? Math.min(parsed.timeout, profile.maxTimeoutSeconds ?? defaultMaxTimeout) : parsed.timeout
  validateSettings({ command: parsed.values.command, timeout, outputLimit: parsed.outputLimit }, profile, true)
  // Shell quoting below can hide a secret that contains a quote, and makes an empty command non-empty.
  checkCommand(parsed.values.command, profileSecrets(profile).map(secret => secret.value ?? ''), true)
  const sudo = parsed.values.sudo === true
  // Native sudo never sends a password, so the remote sudoers policy decides and sudo -n reports its own refusal.
  const command = sudo ? `sudo -n -- /bin/sh -c '${parsed.values.command.replaceAll("'", "'\\''")}'` : parsed.values.command
  if (Buffer.byteLength(command) > 16 * 1024) throw new SshError('COMMAND_INVALID', `With --sudo the quoted command must fit in 16384 UTF-8 bytes. This one needs ${Buffer.byteLength(command)}.`, 2)
  const id = `exec_${randomUUID()}`
  const startedAt = new Date().toISOString()
  const cancellation = new AbortController()
  const cancel = () => cancellation.abort()
  process.once('SIGINT', cancel)
  try {
    return { id, host, account: profile.username, sudo, connectionId: null, startedAt,
      ...await executeCommand(profile, { command, timeout, outputLimit: parsed.outputLimit }, cancellation.signal, true),
      finishedAt: new Date().toISOString(), help: ['Inspect remote state before retrying an uncertain execution. No automatic replay.'] }
  } finally { process.off('SIGINT', cancel) }
}
