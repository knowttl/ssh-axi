import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

delete process.env.SSH_AXI_READ_ONLY

const { name, version, dependencies, devDependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string, version: string, dependencies: Record<string, string>, devDependencies: Record<string, string>
}
const seed = (directory: string): void => {
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ private: true, dependencies, devDependencies }))
  copyFileSync(new URL('../pnpm-lock.yaml', import.meta.url), join(directory, 'pnpm-lock.yaml'))
}

if (process.argv[2] !== '--isolated') {
  // Without --fix-lockfile, pnpm accepts the copied lockfile as is and fetches no metadata.
  const scratch = mkdtempSync(join(tmpdir(), 'ssh-axi-metadata-'))
  seed(scratch)
  const prepared = spawnSync(process.execPath, [process.env.npm_execpath!, '--dir', scratch, 'install', '--lockfile-only', '--fix-lockfile', '--ignore-scripts', '--prefer-offline'], { stdio: 'inherit' })
  rmSync(scratch, { recursive: true, force: true })
  if (prepared.status !== 0) {
    console.error(`Could not prepare package metadata for the offline install (${prepared.error?.message ?? `pnpm exited with ${prepared.signal ?? prepared.status}`}). The isolated test suite did not run. Check access to the package registry and retry.`)
    process.exit(1)
  }
  const isolated = spawnSync(process.execPath, [fileURLToPath(new URL('./netns.ts', import.meta.url)), 'node', fileURLToPath(import.meta.url), '--isolated'], { stdio: 'inherit' })
  process.exit(isolated.status ?? 1)
}
const interfaces = readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(line => line.split(':')[0]!.trim())
if (interfaces.join() !== 'lo') throw new Error(`Tests require a loopback-only network namespace; found ${interfaces.join(', ')}.`)

{
  // Keep the package manager's store and installed fixture on the same filesystem.
  const root = mkdtempSync(join(homedir(), '.ssh-axi-test-'))
  let status = 1
  try {
    const prefix = join(root, 'installed')
    mkdirSync(prefix)
    seed(prefix)
    const tarball = join(root, `${name.replace('@', '').replace('/', '-')}-${version}.tgz`)
    const commands: [string, string[]][] = [
      [process.execPath, [process.env.npm_execpath!, 'pack', '--pack-destination', root]],
      [process.execPath, [process.env.npm_execpath!, '--dir', prefix, 'add', '--offline', '--prod', tarball]],
      [process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/strict-test-reporter.ts', '--test-reporter-destination=stderr', 'test/network-isolation.test.ts', 'test/package-contract.test.ts', 'test/native.test.ts', 'test/authentication.test.ts', 'test/password.test.ts', 'test/output-password.test.ts', 'test/sudo.test.ts', 'test/execution.test.ts', 'test/hosted-parity.test.ts', 'test/profile-secrets.test.ts', 'test/artium.test.ts', 'test/gate-docs.test.ts', 'test/strict-reporter.test.ts', 'test/journey.test.ts']],
    ]
    for (const [command, args] of commands) {
      const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, SSH_AXI_TEST_PREFIX: prefix, SSH_AXI_TEST_TARBALL: tarball } })
      if (result.error) throw result.error
      status = result.status ?? 1
      if (status !== 0) break
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
  process.exit(status)
}
