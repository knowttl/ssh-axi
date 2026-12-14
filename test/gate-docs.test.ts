import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const repoRoot = new URL('..', import.meta.url).pathname
const gateName = /(?<![\w/-])no-mistakes(?![\w-])/i

const markdownFiles = (root: string, directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
  const relative = join(directory, entry.name)
  if (entry.isDirectory()) return relative === join('docs', 'design') ? [] : markdownFiles(root, relative)
  return /\.(mdx?|markdown)$/i.test(entry.name) && !/^CHANGELOG(\.[^.]+)?$/i.test(entry.name) ? [relative] : []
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

test('strict gate guard flags whole-word and dotted gate names and exempts design docs and CHANGELOG', () => {
  withTree({
    'README.md': [
      'The merge gate is no-mistakes.',
      'Mentions No-Mistakes in passing.',
      'The tool refuses a .no-mistakes directory as a target.',
      'Read .no-mistakes.yaml for steps.',
      'Prefix path/no-mistakes and hyphenated no-mistakes-extra are not whole words.',
      '',
    ].join('\n'),
    'docs/guide.md': 'The merge gate is no-mistakes.\n',
    'docs/design/guide.md': 'The merge gate is no-mistakes.\n',
    'docs/design/2025-04-01-old-gate.md': 'The merge gate is no-mistakes.\n',
    'docs/CHANGELOG.md': 'The merge gate is no-mistakes.\n',
    '.no-mistakes.yaml': 'steps: []\n',
  }, root => {
    assert.deepEqual(
      offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')),
      [
        'README.md:1',
        'README.md:2',
        'README.md:3',
        'README.md:4',
        'docs/guide.md:1',
        '.no-mistakes.yaml: remove the retired gate config',
      ],
    )
  })
})

test('gate guard scans .md and .markdown case-insensitively and skips only exact CHANGELOG files', () => {
  withTree({
    'docs/GUIDE.MD': 'Read .no-mistakes.yaml for steps.\n',
    'docs/notes.markdown': 'The merge gate is no-mistakes.\n',
    'docs/NOTES.MARKDOWN': 'Mentions No-Mistakes in passing.\n',
    'docs/page.mdx': 'The merge gate is no-mistakes.\n',
    'docs/ignore.txt': 'The merge gate is no-mistakes.\n',
    'docs/CHANGELOG.md': 'The merge gate is no-mistakes.\n',
    'docs/changelog.markdown': 'The merge gate is no-mistakes.\n',
    'docs/CHANGELOG-notes.md': 'The merge gate is no-mistakes.\n',
    'docs/CHANGELOG.old.md': 'The merge gate is no-mistakes.\n',
    'docs/changelog_2025.markdown': 'The merge gate is no-mistakes.\n',
    'docs/design/notes.markdown': 'The merge gate is no-mistakes.\n',
  }, root => {
    assert.deepEqual(
      offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')).sort(),
      [
        'docs/CHANGELOG-notes.md:1',
        'docs/CHANGELOG.old.md:1',
        'docs/GUIDE.MD:1',
        'docs/NOTES.MARKDOWN:1',
        'docs/changelog_2025.markdown:1',
        'docs/notes.markdown:1',
        'docs/page.mdx:1',
      ],
    )
  })
})
