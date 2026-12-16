import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const command = process.argv.slice(2)
if (command.length === 0) throw new Error('Use node scripts/netns.ts <command> [arguments...].')

// A checkout under /tmp is bound back into the private /tmp through a descriptor opened before the mount hides it.
const privateTmp = [
  'set -e',
  'ip link set lo up',
  'checkout=$1; shift',
  '[ -z "$checkout" ] || exec 3<"$checkout"',
  'mount -t tmpfs -o mode=0700 tmpfs /tmp',
  '[ -z "$checkout" ] || { (umask 077; mkdir -p "$checkout"); mount -c --bind /proc/self/fd/3 "$checkout"; exec 3<&-; }',
  'TMPDIR=/tmp; export TMPDIR; unset TMP TEMP',
  'exec "$@"',
].join('\n')
const unshareArgs = ['-Urnm', '--', 'sh', '-c', privateTmp, 'netns', root.startsWith('/tmp/') ? root : '']

const failure = (binary: string, args: string[], input?: Buffer): string | undefined => {
  const result = spawnSync(binary, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', input ? 'inherit' : 'pipe'] })
  if (result.status === 0) return undefined
  return result.error?.message ?? (result.stderr?.trim().split('\n')[0] || `${binary} exited with status ${result.status}`)
}
const finish = (tier: string, result: SpawnSyncReturns<Buffer>): undefined => {
  if (result.error) console.error(`netns: ${tier}: ${result.error.message}`)
  process.exitCode = result.status ?? 1
}

const dockerRun = (image: string): string | undefined => {
  const store = spawnSync('pnpm', ['store', 'path'], { encoding: 'utf8' })
  const storeDirectory = store.status === 0 ? dirname(store.stdout.trim()) : undefined
  const cacheDirectory = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'pnpm')
  const { ARTIUM_FIXTURE_ROOT } = process.env
  const fixture = ARTIUM_FIXTURE_ROOT ? resolve(ARTIUM_FIXTURE_ROOT) : undefined
  const paths = [root, storeDirectory, cacheDirectory, fixture].filter((path): path is string => !!path && existsSync(path))
  const mounts = [...new Set(paths)].filter((path, _, all) => !all.some(other => path.startsWith(other + '/')))
  const args = ['run', '--rm', '--init', '--pull', 'never', '--network', 'none',
    '--tmpfs', `/tmp:mode=0700,uid=${process.getuid!()},gid=${process.getgid!()},exec`,
    '--user', `${process.getuid!()}:${process.getgid!()}`, '--workdir', root,
    ...mounts.flatMap(path => ['--volume', `${path}:${path}`])]
  const unavailable = failure('docker', [...args, image, 'true'])
  if (unavailable) return unavailable

  const environment = {
    HOME: '/tmp', TMPDIR: '/tmp', PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    npm_execpath: '/usr/local/lib/node_modules/pnpm/bin/pnpm.cjs',
    npm_config_cache_dir: cacheDirectory,
    ...(storeDirectory ? { npm_config_store_dir: storeDirectory } : {}),
  }
  const forwarded = Object.keys(process.env).filter(name => name.startsWith('SSH_AXI_'))
  if (fixture) forwarded.push('ARTIUM_FIXTURE_ROOT')
  console.error(`netns: running under docker --network none (${image})`)
  return finish('docker', spawnSync('docker', [...args,
    ...Object.entries(environment).flatMap(([name, value]) => ['--env', `${name}=${value}`]),
    ...forwarded.flatMap(name => ['--env', name]),
    image, ...command], { stdio: 'inherit', env: { ...process.env, ARTIUM_FIXTURE_ROOT: fixture } }))
}

const isolate = (): string | undefined => {
  if (process.platform !== 'linux') return `${process.platform} has no Linux network namespaces`
  const unshare = failure('unshare', [...unshareArgs, 'true'])
  if (!unshare) {
    console.error('netns: running under unshare -Urnm')
    return finish('unshare', spawnSync('unshare', [...unshareArgs, ...command], { stdio: 'inherit' }))
  }
  const dockerfile = readFileSync(resolve(root, 'scripts/netns.Dockerfile'))
  const image = `ssh-axi-netns:${createHash('sha256').update(dockerfile).digest('hex').slice(0, 12)}`
  const docker = failure('docker', ['info', '--format', '{{.ServerVersion}}'])
    ?? (failure('docker', ['image', 'inspect', image]) && failure('docker', ['build', '--tag', image, '-'], dockerfile))
    ?? dockerRun(image)
  if (docker) return `unshare: ${unshare}; docker: ${docker}`
}

const unavailable = isolate()
if (unavailable && process.env.SSH_AXI_TEST_REQUIRE_NETNS === '1') {
  console.error(`netns: unavailable: ${unavailable}`)
  process.exitCode = 2
} else if (unavailable) console.error(`netns: skipped ${command.join(' ')}: no loopback-only network namespace (${unavailable})`)
