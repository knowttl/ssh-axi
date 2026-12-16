import { resolve } from 'node:path'

export type TestEvent = { type: string, data: { name?: string, file?: string, nesting?: number, skip?: unknown, todo?: unknown, message?: string } }
export type AllowedSkip = { file: string, name: string }

const root = resolve(import.meta.dirname, '..')

export const allowedSkips: AllowedSkip[] = [
  { file: resolve(root, 'test/artium.test.ts'), name: 'Artium discovery, execution, connection lifetime and recovery journeys' },
]

export function findViolations(events: Iterable<TestEvent>, allowed: AllowedSkip[] = allowedSkips): string[] {
  const violations: string[] = []
  for (const { type, data } of events) {
    const label = `${data.file ?? 'unknown file'}: ${data.name ?? 'unnamed'}`
    if ((type === 'test:pass' || type === 'test:fail') && data.skip !== undefined && data.skip !== false) {
      if (!allowed.some(({ file, name }) => data.nesting === 0 && data.file === file && data.name === name)) violations.push(`skipped test: ${label}`)
    } else if ((type === 'test:pass' || type === 'test:fail') && data.todo !== undefined && data.todo !== false) {
      violations.push(`todo test: ${label}`)
    } else if (type === 'test:diagnostic' && /^'only' and 'runOnly' require the --test-only/.test(data.message ?? '')) {
      violations.push(`focused (only) test in ${data.file ?? 'unknown file'}`)
    }
  }
  return violations
}

export default async function* strictTestReporter(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const events: TestEvent[] = []
  for await (const event of source) events.push(event)
  const violations = findViolations(events)
  if (violations.length === 0) return
  process.exitCode = 1
  yield `Unexpected skipped, todo or focused tests:\n${violations.map(violation => `  ${violation}\n`).join('')}`
}
