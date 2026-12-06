import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { askCodex } from '../server/codex.mjs'

test('only a completed conversational voice reply can be delivered before the Codex process exits', async () => {
  for (const options of [{ voice: true }, { voice: false }, { voice: true, actionContext: { scope: 'notes' } }]) {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(),
    })
    const answer = 'Bom dia, Sté.'
    const result = askCodex({
      history: [{ role: 'user', text: 'Bom dia' }], ...options,
    }, () => child)
    try {
      child.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: answer } }) + '\n')
      assert.equal(await Promise.race([result, setImmediate('pending')]), 'pending')
      child.stdout.write(JSON.stringify({ type: 'turn.completed', usage: {} }) + '\n')
      const earlyReply = await Promise.race([result, setImmediate('pending')])
      assert.equal(earlyReply, options.voice && !options.actionContext ? answer : 'pending')
    } finally {
      child.stdout.end()
      child.emit('close', 0)
    }
    assert.equal(await result, answer)
  }
})
