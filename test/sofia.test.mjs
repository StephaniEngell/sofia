import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { startSofiaServer } from '../server/index.mjs'

function call(local, origin, path, { data, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const outbound = request(local + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        Host: new URL(origin).host,
        ...(cookie && { Cookie: cookie }),
        ...(data !== undefined && { Origin: origin, 'Content-Type': 'application/json' }),
      },
    }, (incoming) => {
      const parts = []
      incoming.on('data', (chunk) => parts.push(chunk))
      incoming.on('end', () => resolve({
        status: incoming.statusCode, cookie: incoming.headers['set-cookie']?.[0],
        body: JSON.parse(Buffer.concat(parts)),
      }))
    })
    outbound.on('error', reject)
    outbound.end(data === undefined ? undefined : JSON.stringify(data))
  })
}

function openSocket(local, origin, cookie) {
  const socket = new WebSocket(local.replace('http', 'ws') + '/sofia', {
    headers: { Host: new URL(origin).host, Origin: origin, Cookie: cookie },
  })
  const frames = []
  socket.on('message', (data) => frames.push(JSON.parse(data)))
  return {
    socket, frames,
    waitFor(match) {
      const matchExisting = frames.find(match)
      if (matchExisting) return Promise.resolve(matchExisting)
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          socket.off('message', listener)
          reject(new Error('Expected Sofia frame did not arrive.'))
        }, 3000)
        function listener(raw) {
          const frame = JSON.parse(raw)
          if (!match(frame)) return
          clearTimeout(timer)
          socket.off('message', listener)
          resolve(frame)
        }
        socket.on('message', listener)
      })
    },
  }
}

test('desktop and a privately paired phone share the same persisted conversation', async () => {
  const external = 'https://sofia-test.example'
  const directory = await mkdtemp(join(tmpdir(), 'sofia-test-'))
  const vault = join(directory, 'Obsidian')
  await mkdir(vault)
  await writeFile(join(vault, 'Perfil.md'), '# Perfil\nPrefiro reuniões à tarde.')
  await writeFile(join(vault, 'Projeto Aurora.md'), '# Aurora\nA revisão é na terça-feira.')
  await writeFile(join(directory, 'memory.json'), JSON.stringify({ vault, profile: 'Perfil.md' }))
  const received = []
  const previous = process.env.SOFIA_PUBLIC_ORIGIN
  process.env.SOFIA_PUBLIC_ORIGIN = external
  let server
  try {
    server = await startSofiaServer({
      files: 'public', dataDirectory: directory,
      handleAsk: async ({ history, memory, voice, actionContext }) => {
        received.push({ memory, voice, history })
        if (actionContext?.scope === 'notes') {
          return 'SOFIA_ACTION\n' + JSON.stringify({ kind: 'append_note', path: 'Reunião.md', text: 'Foi combinada uma revisão.' })
        }
        return 'Olá! ' + history.at(-1).text
      },
    })
    const local = server.origin
    const owner = 'sofia_session=' + server.ownerToken
    assert.equal((await call(local, local, '/api/session')).body.authorized, false)
    assert.equal((await call(local, external, '/api/pair-link', { data: {}, cookie: owner })).status, 401)
    const link = await call(local, local, '/api/pair-link', { data: {}, cookie: owner })
    assert.equal(link.status, 200)
    const code = new URLSearchParams(new URL(link.body.url).hash.slice(1)).get('parear')
    const accepted = await call(local, external, '/api/pair', { data: { code } })
    assert.equal(accepted.status, 200)
    assert.match(accepted.cookie, /HttpOnly; Secure; SameSite=Strict/)
    assert.equal((await call(local, external, '/api/pair', { data: { code } })).status, 403)

    const mobileCookie = accepted.cookie.split(';')[0]
    const mobile = openSocket(local, external, mobileCookie)
    const desktop = openSocket(local, local, owner)
    await Promise.all([mobile, desktop].map((client) => client.waitFor((frame) => frame.type === 'ready')))
    const requestId = '2c906e78-6192-4d3a-bf16-120875a8c2c8'
    mobile.socket.send(JSON.stringify({ type: 'ask', text: 'Qual a data do projeto Aurora?', mode: 'voice', requestId }))
    const response = await desktop.waitFor((frame) => frame.type === 'turn' && frame.turn.role === 'sofia')
    assert.equal(response.turn.text, 'Olá! Qual a data do projeto Aurora?')
    assert.equal(response.turn.replyTo, requestId)
    const sameResponse = await mobile.waitFor((frame) => frame.type === 'turn' && frame.turn.role === 'sofia')
    assert.equal(sameResponse.turn.id, response.turn.id)
    assert.equal(received[0].voice, true)
    assert.match(received[0].memory.profile.text, /à tarde/)
    assert.equal(received[0].memory.excerpts[0].source, 'Projeto Aurora.md')
    const state = JSON.parse(await readFile(join(directory, 'sofia.json'), 'utf8'))
    assert.equal(state.chats[0].turns.length, 2)
    assert.equal(JSON.stringify(state).includes('Prefiro reuniões'), false)
    await writeFile(join(vault, 'Perfil.md'), '# Perfil\nPrefiro reuniões pela manhã.')
    desktop.socket.send(JSON.stringify({ type: 'ask', text: 'Qual horário eu prefiro?' }))
    await desktop.waitFor((frame) => frame.type === 'turn' && frame.turn.role === 'sofia' && frame.turn.id !== response.turn.id)
    assert.equal(received[1].voice, false)
    assert.match(received[1].memory.profile.text, /pela manhã/)

    mobile.socket.send(JSON.stringify({ type: 'create_chat' }))
    const newChat = await mobile.waitFor((frame) => frame.type === 'created_chat' && frame.chatId !== 'principal')
    assert.deepEqual(newChat.turns, [])
    mobile.socket.send(JSON.stringify({ type: 'ask', chatId: newChat.chatId, text: 'Salve a revisão em uma nota no Obsidian.' }))
    const saved = await mobile.waitFor((frame) => frame.type === 'turn' && frame.chatId === newChat.chatId && frame.turn.role === 'sofia')
    assert.match(saved.turn.text, /Criei e salvei/)
    assert.equal((await readFile(join(vault, 'Reunião.md'), 'utf8')).trim(), 'Foi combinada uma revisão.')
    assert.equal(received[2].history.length, 1)
    assert.match(received[2].memory.profile.text, /pela manhã/)
    mobile.socket.send(JSON.stringify({ type: 'ask', chatId: newChat.chatId, text: 'Me chama de Sté.' }))
    const nickname = await mobile.waitFor((frame) => frame.type === 'turn' && frame.chatId === newChat.chatId && frame.turn.role === 'sofia' && frame.turn.id !== saved.turn.id)
    assert.match(nickname.turn.text, /Sté/)
    assert.match(await readFile(join(vault, 'Perfil.md'), 'utf8'), /Como me chamar:\*\* Sté/)
    const chatsState = JSON.parse(await readFile(join(directory, 'sofia.json'), 'utf8')).chats
    assert.deepEqual(chatsState.map((chat) => chat.turns.length), [4, 4])
    mobile.socket.send(JSON.stringify({ type: 'close_chat', chatId: newChat.chatId }))
    await desktop.waitFor((frame) => frame.type === 'chats' && frame.chats.some((chat) => chat.id === newChat.chatId && chat.closed))
    assert.equal(JSON.parse(await readFile(join(directory, 'sofia.json'), 'utf8')).chats[1].closed, true)
    desktop.socket.send(JSON.stringify({ type: 'reopen_chat', chatId: newChat.chatId }))
    const reopened = await desktop.waitFor((frame) => frame.type === 'reopened_chat' && frame.chatId === newChat.chatId)
    assert.deepEqual(reopened.turns, chatsState[1].turns)
    assert.equal(JSON.parse(await readFile(join(directory, 'sofia.json'), 'utf8')).chats[1].closed, false)
    assert.equal((await call(local, external, '/api/notifications/test', { data: {}, cookie: mobileCookie })).status, 409)
    const invalid = { endpoint: 'https://127.0.0.1/private', keys: {} }
    assert.equal((await call(local, external, '/api/notifications/subscribe', { data: invalid, cookie: mobileCookie })).status, 400)
    mobile.socket.close()
    desktop.socket.close()
  } finally {
    await server?.close()
    if (previous === undefined) delete process.env.SOFIA_PUBLIC_ORIGIN
    else process.env.SOFIA_PUBLIC_ORIGIN = previous
  }
})
