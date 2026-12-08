import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const gatePhrases = [
  /no-mistakes (test )?(step|gate|pipeline|check|review|validation)/i,
  /(gate|gated|validated|checked|reviewed) (by|through|with|via) (the )?no-mistakes/i,
  /\bno-mistakes\b.*\b(runs|gates|validates|reviews)\b/i,
  /\bno-mistakes\b.*\bmerge\b/i,
  /\bno-mistakes\b.*\bgate\b/i,
]

const files = (directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
  const relative = join(directory, entry.name)
  if (entry.isDirectory()) return files(relative)
  return /\.mdx?$/i.test(entry.name) && !/^CHANGELOG/i.test(entry.name) ? [relative] : []
})

test('instruction files and docs do not describe no-mistakes as the current gate', () => {
  const targets = [
    ...['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md'].filter(name => existsSync(join(root, name))),
    ...(existsSync(join(root, 'docs')) ? files('docs') : []),
  ]
  const offenders = targets.flatMap(target => readFileSync(join(root, target), 'utf8').split('\n')
    .flatMap((line, index) => gatePhrases.some(phrase => phrase.test(line)) ? [`${target}:${index + 1}: ${line.trim()}`] : []))
  assert.deepEqual(offenders, [], 'Describe the gate as the repo check command plus independent review, not no-mistakes')
})
