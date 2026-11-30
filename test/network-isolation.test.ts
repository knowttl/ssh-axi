import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:net'

test('outbound connections from the test run cannot leave the loopback-only namespace', async () => {
  const socket = connect({ host: '192.0.2.1', port: 22, timeout: 2000 })
  const outcome = await new Promise<string>(resolve => {
    socket.once('error', error => resolve((error as NodeJS.ErrnoException).code ?? error.message))
    socket.once('timeout', () => resolve('timed out'))
    socket.once('connect', () => resolve('connected'))
  })
  socket.destroy()
  assert.equal(outcome, 'ENETUNREACH')
})
