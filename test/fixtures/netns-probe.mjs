import { chmodSync, closeSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const hostMarker = process.argv[2]
const { openPrivateFile } = await import(pathToFileURL(join(root, 'dist/profile.js')).href)
const refusal = action => { try { action(); return 'accepted' } catch (error) { return error.code ?? error.message } }

const temporary = tmpdir()
const entries = readdirSync(temporary)
const ancestors = []
for (let directory = dirname(root); directory.startsWith(temporary + sep); directory = dirname(directory)) {
  ancestors.push({ directory, mode: statSync(directory).mode & 0o7777 })
}

const directory = mkdtempSync(join(temporary, 'profile-'))
const file = join(directory, 'config.json')
writeFileSync(file, '{}', { mode: 0o600 })
const protectedFile = refusal(() => closeSync(openPrivateFile(file, true)))
chmodSync(file, 0o644)
const readableSecret = refusal(() => closeSync(openPrivateFile(file, true)))
chmodSync(file, 0o600)
chmodSync(directory, 0o775)
const writableParent = refusal(() => closeSync(openPrivateFile(file, true)))

const socket = connect({ host: '192.0.2.1', port: 22, timeout: 2000 })
const network = await new Promise(resolve => {
  socket.once('error', error => resolve(error.code ?? error.message))
  socket.once('timeout', () => resolve('timed out'))
  socket.once('connect', () => resolve('connected'))
})
socket.destroy()

console.log(JSON.stringify({
  checkout: readFileSync(join(root, 'marker.txt'), 'utf8'),
  environment: process.env.TMPDIR, temporary, mode: statSync(temporary).mode & 0o7777,
  owner: statSync(temporary).uid === process.getuid(), entries, ancestors,
  hostMarkerVisible: existsSync(hostMarker),
  interfaces: readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(line => line.split(':')[0].trim()),
  network, protectedFile, readableSecret, writableParent,
}))
