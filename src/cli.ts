import { encode } from '@toon-format/toon'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { resolve, sep } from 'node:path'
import { configPath, loadConfiguration, selectProfile, profileSecrets, type Profile } from './profile.js'
import { doctor } from './doctor.js'
import { SshError } from './errors.js'
import { executeNative } from './native-execution.js'

import { commandHelp, parseArguments } from './arguments.js'

function displayPath(path: string): string {
  const home = homedir()
  return home && path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path
}

function projection(name: string, profile: Profile) {
  return { id: name, address: profile.address, port: profile.port, username: profile.username }
}

export async function main(args: readonly string[]): Promise<void> {
  const json = args.includes('--json')
  const output = (value: unknown) => console.log(json ? JSON.stringify(value) : encode(value as Record<string, unknown>))
  try {
    const parsed = parseArguments(args, true)
    if (parsed.help) {
      output(commandHelp(parsed.command))
      return
    }
    const path = configPath(parsed.config)
    if (parsed.command === 'config path') { output({ path }); return }
    if (parsed.command.startsWith('execution ') || parsed.command.startsWith('connection ')) throw new SshError('HOSTED_REQUIRED', 'Use artium-axi ssh-axi for managed connections and executions.')
    const config = loadConfiguration(path, true)
    if (['', 'host list', 'profile list'].includes(parsed.command)) {
      const hosts = Object.entries(config.profiles).map(([name, profile]) => projection(name, profile))
      output({ ...(parsed.command === '' ? { bin: displayPath(resolve(fileURLToPath(new URL('./main.js', import.meta.url)))),
        description: 'Discover approved SSH hosts and run bounded commands.' } : {}),
        hosts, count: hosts.length, ...(hosts.length ? {} : { message: 'No configured hosts found.' }),
        help: hosts.length ? ['ssh-axi host show <host>', 'ssh-axi doctor <host>'] : ['ssh-axi config path', 'ssh-axi profile list --help'] })
      return
    }
    const selected = selectProfile(config, parsed.profile)
    if (parsed.command === 'exec') {
      const result = await executeNative(selected.name, selected.profile, parsed)
      output(result)
      process.exitCode = result.outcome === 'completed' ? 0 : result.remoteExit && result.remoteExit > 0 && result.remoteExit <= 255 ? result.remoteExit : 1
      return
    }
    if (parsed.command === 'host show') { output({ host: projection(selected.name, selected.profile) }); return }
    if (parsed.command === 'auth status') {
      const secrets = profileSecrets(selected.profile, 'status')
      output({ profile: selected.name,
        ...Object.fromEntries(secrets.map(secret => {
          const status = secret.value !== undefined && (secret.name !== 'privateKey' || secret.value !== '') ? 'available' : secret.required ? 'missing' : 'absent'
          return [secret.name, status]
        })),
        ...Object.fromEntries(secrets.map(secret => [`${secret.name}Source`, secret.source])), network: 'not checked' })
      return
    }
    output({ host: selected.name, ...await doctor(selected.profile, true), commandsExecuted: 0 })
  } catch (error) {
    const safe = error instanceof SshError ? error : new SshError('INTERNAL_ERROR', 'The SSH operation failed.')
    output({ error: { code: safe.code, message: safe.message }, help: ['ssh-axi --help'] })
    process.exitCode = safe.exitCode
  }
}
