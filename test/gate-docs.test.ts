import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const repoRoot = new URL('..', import.meta.url).pathname
const gatePhrases = [
  /\bno-mistakes (?:merge )?(?:gate|pipeline|check|validation|review|test(?: step)?|step)\b/i,
  /\b(?:gate|gated|gates|validated|validates|checked|reviewed|shipped|pushed|push|pushes|pushing|enforced) (?:by|through|with|via|to) (?:the )?(?:[`'"])?(?:\S*\/)?no-mistakes(?![\w-])/i,
  /\b(?:run|runs|running|use|uses|using) (?:[`'"])?(?:\S*\/)?no-mistakes(?![\w-])/i,
  /\bgit push no-mistakes\b/i,
  /\b(?:see|read|reads|refer to|check|edit|update|configure|configured in|defined in|steps in|settings in) (?:the )?(?:[`'"])?\S*\.no-mistakes\.ya?ml(?![\w-])/i,
]
const gateName = { test: (line: string): boolean => gatePhrases.some(phrase => phrase.test(line)) }

const isDatedHistoricalNote = (relative: string): boolean => {
  const parts = relative.split(/[\\/]/)
  return parts[0] === 'docs' && parts[1] === 'design' && parts.slice(2).some(part => /^\d{4}-\d{2}-\d{2}(?:[-_.]|$)/.test(part))
}

const markdownFiles = (root: string, directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
  const relative = join(directory, entry.name)
  if (entry.isDirectory()) return markdownFiles(root, relative)
  if (!/\.mdx?$/i.test(entry.name) || /^CHANGELOG/i.test(entry.name) || isDatedHistoricalNote(relative)) return []
  return [relative]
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

test('gate guard matches explicit current gate phrases, path and config mentions, and ignores passing mentions', () => {
  withTree({
    'README.md': [
      'Set SSH_AXI_TEST_REQUIRE_NETNS=1, as the no-mistakes test step does.',
      'The gate runs /usr/local/bin/no-mistakes on each change.',
      'Read the .no-mistakes.yaml file for steps.',
      'Mentions No-Mistakes in passing.',
      'Earlier design notes compared no-mistakes with other tools.',
      'The tool refuses a .no-mistakes directory as a target.',
      'Run no-mistakes before merge.',
      '',
    ].join('\n'),
  }, root => {
    assert.deepEqual(
      offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')),
      ['README.md:1', 'README.md:2', 'README.md:3', 'README.md:7'],
    )
  })
})

test('gate guard scans undated design docs and exempts only dated historical notes', () => {
  withTree({
    'docs/design/guide.md': 'Every change is validated by no-mistakes before merge.\n',
    'docs/design/2025-04-01-old-gate.md': 'Every change is validated by no-mistakes before merge.\n',
    'docs/CHANGELOG.md': 'Run no-mistakes before merge.\n',
  }, root => {
    assert.deepEqual(
      offendersIn(root).map(line => line.split(':').slice(0, 2).join(':')),
      ['docs/design/guide.md:1'],
    )
  })
})
