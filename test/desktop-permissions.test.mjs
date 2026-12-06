import assert from 'node:assert/strict'
import test from 'node:test'
import { configurePermissions } from '../desktop/permissions.mjs'

test('the desktop grants audio to its own main frame with a serialized origin', () => {
  const origin = 'http://127.0.0.1:47177'
  const contents = { getURL: () => origin + '/' }
  let check
  let request
  configurePermissions({
    setPermissionCheckHandler: (handler) => { check = handler },
    setPermissionRequestHandler: (handler) => { request = handler },
  }, origin)

  const audio = { mediaType: 'audio', isMainFrame: true }
  const ask = (requestingUrl, mediaTypes) => {
    let granted
    request(contents, 'media', (value) => { granted = value }, {
      requestingUrl, mediaTypes, isMainFrame: true,
    })
    return granted
  }

  assert.equal(check(contents, 'media', origin + '/', audio), true)
  assert.equal(check(contents, 'media', origin, { ...audio, mediaType: 'video' }), false)
  assert.equal(check(contents, 'media', origin, { ...audio, isMainFrame: false }), false)
  assert.equal(check(contents, 'media', 'http://127.0.0.1:47178/', audio), false)
  assert.equal(ask(origin + '/', ['audio']), true)
  assert.equal(ask(origin + '/', ['audio', 'video']), false)
  assert.equal(ask('http://127.0.0.1:47178/', ['audio']), false)
})
