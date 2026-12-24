import { SshError } from './errors.js'

// Share the same vocabulary at command admission, worker output and the parent
// boundary. Values never become diagnostics or persisted scanner state.
export function secretPatterns(secrets: readonly string[], shifted = true): string[] {
  return [...new Set(secrets.filter(Boolean).flatMap(secret => {
    const values = [secret, ...secret.split(/\r?\n/).filter(line => line.length >= 16)]
    return values.flatMap(value => [value, JSON.stringify(value).slice(1, -1), ...(shifted ? encodedCores(value) : []),
      encodeURIComponent(value), Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64url'),
      Buffer.from(value).toString('hex'), Buffer.from(value).toString('hex').toUpperCase(),
      [...value].map(character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')])
  }))]
}

// Base64 of a longer text can carry the secret at any of three byte alignments.
function encodedCores(value: string): string[] {
  const bytes = Buffer.from(value)
  if (bytes.length < 8) return []
  return [0, 1, 2].flatMap(offset => (['base64', 'base64url'] as const).map(encoding => Buffer.concat([Buffer.alloc(offset), bytes]).toString(encoding)
    .slice(Math.ceil(offset * 8 / 6), Math.floor((offset + bytes.length) * 8 / 6))))
}

export function containsSecret(value: string, patterns: readonly string[]): boolean {
  return patterns.some(pattern => value.includes(pattern))
    || /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:Bearer |gh[pousr]_|github_pat_)[A-Za-z0-9_./+=-]{16,}/i.test(value)
}

// Output is always withheld at shifted base64 offsets. A command is refused for them only in a
// native run, so Artium, which also imports this check into its server, admits what it did before.
export function checkCommand(command: string, secrets: readonly string[], native = false): void {
  if (command.includes('\0') || Buffer.byteLength(command) > 16 * 1024 || !command.length) {
    throw new SshError('COMMAND_INVALID', 'Commands must contain 1-16384 UTF-8 bytes and no NUL.', 2)
  }
  if (containsSecret(command, secretPatterns(secrets, native))) throw new SshError('SECRET_IN_COMMAND', 'Command contains protected material. The command was not dispatched.')
}

export class Output {
  private readonly decoder = new TextDecoder('utf-8')
  private tail = ''
  private safeTail = ''
  private text = ''
  private terminal: 'text' | 'escape' | 'csi' | 'osc' | 'oscEscape' = 'text'
  private readonly window: number
  receivedBytes = 0
  retainedBytes = 0
  truncated = false
  encodingLoss = false
  withheld = false

  constructor(private readonly patterns: readonly string[], private readonly limit: number) {
    this.window = Math.max(256, ...patterns.map(pattern => pattern.length))
  }

  push(bytes: Buffer): void {
    this.receivedBytes += bytes.length
    this.consume(this.decoder.decode(bytes, { stream: true }))
  }

  private consume(value: string): void {
    this.encodingLoss ||= value.includes('\uFFFD')
    const scan = this.tail + value
    this.withheld ||= containsSecret(scan, this.patterns)
    this.tail = scan.slice(-this.window)
    // Escape sequences can span chunks. Keep only the parser state, never an
    // unbounded pending OSC title or CSI parameter string.
    let safe = ''
    for (const character of value) {
      if (this.terminal === 'osc' || this.terminal === 'oscEscape') {
        if (character === '\x07' || character === '\x9c' || this.terminal === 'oscEscape' && character === '\\') this.terminal = 'text'
        else this.terminal = character === '\x1b' ? 'oscEscape' : 'osc'
      } else if (this.terminal === 'csi') {
        if (character >= '@' && character <= '~') this.terminal = 'text'
      } else if (this.terminal === 'escape') {
        this.terminal = character === '[' ? 'csi' : character === ']' ? 'osc' : 'text'
      } else if (character === '\x1b') this.terminal = 'escape'
      else if (character === '\x9b') this.terminal = 'csi'
      else if (character === '\x9d') this.terminal = 'osc'
      else if (!/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(character)) safe += character
    }
    const safeScan = this.safeTail + safe
    this.withheld ||= containsSecret(safeScan, this.patterns)
    this.safeTail = safeScan.slice(-this.window)
    if (this.withheld) { this.text = ''; this.retainedBytes = 0; return }
    if (this.truncated) return
    const bytes = Buffer.from(safe)
    const remaining = this.limit - this.retainedBytes
    let end = Math.min(bytes.length, remaining)
    // Back up to a complete codepoint without discarding a real replacement character.
    while (end > 0 && end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--
    const retained = bytes.subarray(0, end).toString('utf8')
    this.text += retained
    this.retainedBytes += Buffer.byteLength(retained)
    this.truncated ||= bytes.length > remaining
  }

  finish() {
    this.consume(this.decoder.decode())
    return { text: this.withheld ? '' : this.text, receivedBytes: this.receivedBytes,
      retainedBytes: this.retainedBytes, truncated: this.truncated, encodingLoss: this.encodingLoss,
      withheld: this.withheld, unit: 'bytes' as const }
  }
}
