import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const gateName = /(?<![.\w/-])no-mistakes(?![\w-])/i

const markdownFiles = (directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
  const relative = join(directory, entry.name)
  if (entry.isDirectory()) return relative === join('docs', 'design') ? [] : markdownFiles(relative)
  return /\.mdx?$/i.test(entry.name) && !/^CHANGELOG/i.test(entry.name) ? [relative] : []
})

test('instruction files and docs do not name the retired merge gate', () => {
  const targets = [
    ...['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md'].filter(name => existsSync(join(root, name))),
    ...(existsSync(join(root, 'docs')) ? markdownFiles('docs') : []),
  ]
  const offenders = targets.flatMap(target => readFileSync(join(root, target), 'utf8').split('\n')
    .flatMap((line, index) => gateName.test(line) ? [`${target}:${index + 1}: ${line.trim()}`] : []))
  if (existsSync(join(root, '.no-mistakes.yaml'))) offenders.push('.no-mistakes.yaml: remove the retired gate config')
  assert.deepEqual(offenders, [], 'Describe the gate as the repo check command plus independent review')
})
