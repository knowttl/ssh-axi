import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const command = process.argv.slice(2)
if (command.length === 0) throw new Error('Use node scripts/netns.ts <command> [arguments...].')

const failure = (binary: string, args: string[], input?: Buffer): string | undefined => {
  const result = spawnSync(binary, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', input ? 'inherit' : 'pipe'] })
  if (result.status === 0) return undefined
  return result.error?.message ?? (result.stderr?.trim().split('\n').at(-1) || `${binary} exited with status ${result.status}`)
}
const finish = (tier: string, result: SpawnSyncReturns<Buffer>): undefined => {
  if (result.error) console.error(`netns: ${tier}: ${result.error.message}`)
  process.exitCode = result.status ?? 1
}

const dockerRun = (image: string): SpawnSyncReturns<Buffer> => {
  const store = spawnSync('pnpm', ['store', 'path'], { encoding: 'utf8' })
  const storeDirectory = store.status === 0 ? dirname(store.stdout.trim()) : undefined
  const cacheDirectory = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'pnpm')
  const fixture = process.env.ARTIUM_FIXTURE_ROOT
  const paths = [root, process.cwd(), storeDirectory, cacheDirectory, fixture].filter((path): path is string => !!path && existsSync(path))
  const mounts = [...new Set(paths)].filter((path, _, all) => !all.some(other => path.startsWith(other + '/')))
  const environment = {
    HOME: '/tmp', PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    npm_execpath: '/usr/local/lib/node_modules/pnpm/bin/pnpm.cjs',
    npm_config_cache_dir: cacheDirectory,
    ...(storeDirectory ? { npm_config_store_dir: storeDirectory } : {}),
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('SSH_AXI_') || name === 'ARTIUM_FIXTURE_ROOT')),
  }
  return spawnSync('docker', ['run', '--rm', '--init', '--pull', 'never', '--network', 'none', '--tmpfs', '/tmp:mode=1777,exec',
    '--user', `${process.getuid!()}:${process.getgid!()}`, '--workdir', process.cwd(),
    ...mounts.flatMap(path => ['--volume', `${path}:${path}`]),
    ...Object.entries(environment).flatMap(([name, value]) => ['--env', `${name}=${value}`]),
    image, ...command], { stdio: 'inherit' })
}

const isolate = (): string | undefined => {
  if (process.platform !== 'linux') return `${process.platform} has no Linux network namespaces`
  const unshare = failure('unshare', ['-Urnm', 'true'])
  if (!unshare) {
    console.error('netns: running under unshare -Urnm')
    return finish('unshare', spawnSync('unshare', ['-Urnm', '--', 'sh', '-c',
      'ip link set lo up && mount -t tmpfs -o mode=1777 tmpfs /tmp && exec "$@"', 'netns', ...command], { stdio: 'inherit' }))
  }
  const dockerfile = readFileSync(resolve(root, 'scripts/netns.Dockerfile'))
  const image = `ssh-axi-netns:${createHash('sha256').update(dockerfile).digest('hex').slice(0, 12)}`
  const docker = failure('docker', ['info', '--format', '{{.ServerVersion}}'])
    ?? (failure('docker', ['image', 'inspect', image]) && failure('docker', ['build', '--tag', image, '-'], dockerfile))
  if (docker) return `unshare: ${unshare}; docker: ${docker}`
  console.error(`netns: running under docker --network none (${image})`)
  return finish('docker', dockerRun(image))
}

const unavailable = isolate()
if (unavailable && process.env.SSH_AXI_TEST_REQUIRE_NETNS === '1') {
  console.error(`netns: unavailable: ${unavailable}`)
  process.exitCode = 2
} else if (unavailable) console.error(`netns: skipped ${command.join(' ')}: no loopback-only network namespace (${unavailable})`)
