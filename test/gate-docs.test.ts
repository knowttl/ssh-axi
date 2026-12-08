import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const repoRoot = new URL('..', import.meta.url).pathname
const gatePhrases = [
  /\bno-mistakes (gate|pipeline|check|validation|review)\b/i,
  /\b(gate|gated|gates|validated|validates|checked|reviewed|shipped|pushed|enforced) (by|through|with|via) (the )?(\S*\/)?no-mistakes(?![\w-])/i,
  /\b(run|runs|running|use|uses|using) (\S*\/)?no-mistakes(?![\w-])/i,
  /\bgit push no-mistakes\b/i,
  /\b(see|read|reads|edit|configured in|steps in|settings in) (the )?\S*\.no-mistakes\.ya?ml(?![\w-])/i,
]
const gateName = { test: (line: string): boolean => gatePhrases.some(phrase => phrase.test(line)) }

const markdownFiles = (root: string, directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
  const relative = join(directory, entry.name)
  if (entry.isDirectory()) return markdownFiles(root, relative)
  return /\.mdx?$/i.test(entry.name) && !/^CHANGELOG/i.test(entry.name) ? [relative] : []
})

const offendersIn = (root: string): string[] => {
  const targets = [
    ...['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md'].filter(name => existsSync(join(root, name))),
    ...(existsSync(join(root, 'docs')) ? markdownFiles(root, 'docs') : []),
  ]
  const offenders = targets.flatMap(target => readFileSync(join(root, target), 'utf8').split('\n')
    .flatMap((line, index) => gateName.test(line) ? [`${target}:${index + 1}: ${line.trim()}`] : []))
  if (existsSync(join(root, '.no-mistakes.yaml'))) offenders.push('.no-mistakes.yaml: remove the retired gate config')
  return offenders
}

const withTree = (files: Record<string, string>, check: (root: string) => void): void => {
  const root = mkdtempSync(join(tmpdir(), 'gate-docs-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true })
      writeFileSync(join(root, name), content)
    }
    check(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('instruction files and docs do not name the retired merge gate', () => {
  assert.deepEqual(offendersIn(repoRoot), [], 'Describe the gate as the repo check command plus independent review')
})

test('gate guard flags the retired executable by path and its config file name', () => {
  withTree({
    'README.md': 'The gate runs ~/.local/bin/no-mistakes on each change.\nRead the .no-mistakes.yaml file for steps.\nThe tool refuses a .no-mistakes directory as a target.\n',
  }, root => {
    assert.deepEqual(offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')), ['README.md:1', 'README.md:2'])
  })
})

test('gate guard scans current guides under docs/design', () => {
  withTree({ 'docs/design/guide.md': 'Every change is validated by no-mistakes before merge.\n' }, root => {
    assert.deepEqual(offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')), ['docs/design/guide.md:1'])
  })
})

test('gate guard flags current gate claims and leaves historical mentions alone', () => {
  withTree({
    'docs/design/notes.md': [
      'Every change is gated by no-mistakes before merge.',
      'Earlier design notes compared no-mistakes with other tools.',
      'Design history: no-mistakes was retired in favour of the repo check.',
      'See .no-mistakes.yaml for the steps.',
      'The tool refuses a .no-mistakes directory as a target.',
      'Run no-mistakes before you push.',
      '',
    ].join('\n'),
  }, root => {
    assert.deepEqual(offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')), ['docs/design/notes.md:1', 'docs/design/notes.md:4', 'docs/design/notes.md:6'])
  })
})

test('strict gate guard flags the gate name as a word and exempts design notes and directory names', () => {
  withTree({
    'docs/guide.md': 'Run no-mistakes before merge.\nMentions No-Mistakes in passing.\nThe tool refuses a .no-mistakes directory.\n',
    'docs/design/old.md': 'Run no-mistakes before merge.\n',
    'docs/CHANGELOG.md': 'Run no-mistakes before merge.\n',
  }, root => {
    assert.deepEqual(offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')), ['docs/guide.md:1', 'docs/guide.md:2'])
  })
})
