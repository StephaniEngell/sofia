import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { performance as clock } from 'node:perf_hooks'
import { WebSocket, WebSocketServer } from 'ws'
import qr from 'qrcode'
import { createActions } from './actions/index.mjs'
import { askCodex } from './codex.mjs'
import { createChats } from './chats.mjs'
import { createObsidianMemory } from './memory/index.mjs'
import { topicForMessage, topicFromHistory } from './model-routing.mjs'
import { createNotifications } from './notifications.mjs'
import { createVoicePerformance } from './performance.mjs'
import { createTranscriber, MAX_AUDIO_BYTES } from './speech/index.mjs'
import { createSpeech } from './voice/index.mjs'
import { createVoiceSettings } from './voice/elevenlabs.mjs'
import { speakWithRecovery } from './voice/playback.mjs'
import { createMobileTunnel } from './tunnel.mjs'

const MAX_MESSAGE = 4000
const PAIR_CODE_MS = 10 * 60 * 1000
const COOKIE_LIFETIME = 30 * 24 * 60 * 60
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.glb': 'model/gltf-binary',
}
const secret = () => randomBytes(32).toString('base64url')
const fingerprint = (value) => createHash('sha256').update(value).digest('base64url')

function getCookie(request) {
  return request.headers.cookie?.match(/(?:^|;\s*)sofia_session=([\w-]{43})(?:;|$)/)?.[1] ?? ''
}

async function readBody(request, limit) {
  const parts = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new Error('Solicitação grande demais.')
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

async function readJson(request) {
  return JSON.parse((await readBody(request, 16_384)).toString('utf8'))
}

export async function startSofiaServer({
  files, dataDirectory, speechDirectory, voiceStorage, port = 0, handleAsk = askCodex,
  transcribe = createTranscriber(speechDirectory ?? resolve(dataDirectory, 'speech')),
}) {
  const performance = createVoicePerformance(clock.now())
  const filesRoot = resolve(files)
  mkdirSync(dataDirectory, { recursive: true })
  const workspace = resolve(dataDirectory, 'conversation')
  mkdirSync(workspace, { recursive: true })
  const voice = createSpeech(dataDirectory)
  const voiceSettings = createVoiceSettings(dataDirectory, voiceStorage)
  const memoryContext = createObsidianMemory(dataDirectory)
  const runAction = createActions(dataDirectory)
  const voiceMemory = new WeakMap()
  const database = resolve(dataDirectory, 'sofia.json')
  const state = { turns: [], devices: {}, subscriptions: {} }
  try { Object.assign(state, JSON.parse(readFileSync(database, 'utf8'))) } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  function persist() {
    writeFileSync(database + '.tmp', JSON.stringify(state), { mode: 0o600 })
    renameSync(database + '.tmp', database)
  }
  const chats = createChats(state, persist)

  const tunnel = createMobileTunnel({ directory: dataDirectory, egress: process.env.SOFIA_PUBLIC_ORIGIN })
  const notifications = createNotifications(state, persist, () => tunnel.origin)
  const ownerToken = secret()
  let localOrigin
  let pairedCode = null
  let stopping = false
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 24_000 })
  const speakingRequests = new Map()

  function requestInfo(request) {
    const host = request.headers.host
    const publicOrigin = tunnel.origin
    const origin = host === new URL(localOrigin).host ? localOrigin :
      publicOrigin && host === new URL(publicOrigin).host ? publicOrigin : ''
    const token = getCookie(request)
    const deviceId = token && fingerprint(token)
    const owner = origin === localOrigin && token === ownerToken
    const device = owner ? 'desktop' : origin && origin === publicOrigin &&
      state.devices[deviceId] > Date.now() ? deviceId : ''
    return { origin, device, owner }
  }

  function send(socket, message) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }
  function broadcast(message) {
    for (const socket of sockets.clients) send(socket, message)
  }
  function chatFrame(chat, type = 'chat') {
    return chat ? { type, chatId: chat.id, turns: chat.turns, busy: chats.active.has(chat.id) } :
      { type, chatId: '', turns: [], busy: false }
  }

  function publishChats() {
    broadcast({ type: 'chats', chats: chats.summary() })
  }

  function addTurn(chat, turn, trace) {
    const persisted = trace?.start('chat_store_write_ms')
    try { chats.addTurn(chat, turn) } finally { persisted?.() }
    broadcast({ type: 'turn', chatId: chat.id, turn })
  }

  async function onMessage(client, raw, device) {
    let message
    try { message = JSON.parse(raw) } catch { return }
    if (message?.type === 'create_chat') {
      const chat = chats.create()
      publishChats()
      send(client, chatFrame(chat, 'created_chat'))
      return
    }
    const chat = message?.chatId === undefined ? chats.first() : chats.get(message.chatId)
    if (!chat) return send(client, { type: 'error', chatId: message?.chatId, message: 'Este chat não está disponível.' })
    if (message?.type === 'close_chat' || message?.type === 'reopen_chat') {
      chats.setClosed(chat, message.type === 'close_chat')
      publishChats()
      if (!chat.closed) send(client, chatFrame(chat, 'reopened_chat'))
      return
    }
    if (message?.type === 'interrupt') {
      chats.active.get(chat.id)?.abort()
      return
    }
    if (chat.closed) return send(client, { type: 'error', chatId: chat.id, message: 'Reabra o chat para voltar à conversa.' })
    if (message?.type === 'open_chat') return send(client, chatFrame(chat))
    if (message?.type !== 'ask' || typeof message.text !== 'string') return
    if (chats.active.has(chat.id)) {
      return send(client, { type: 'error', chatId: chat.id, message: 'A Sofia já está respondendo neste chat.' })
    }
    const text = message.text.trim()
    if (!text || text.length > MAX_MESSAGE) return
    const replyTo = typeof message.requestId === 'string' && /^[0-9a-f-]{36}$/i.test(message.requestId)
      ? message.requestId : undefined
    const trace = message.mode === 'voice' ? performance.get(device, replyTo, true) : undefined
    const answered = trace?.start('answer_server_ms')
    const active = new AbortController()
    chats.active.set(chat.id, active)
    try {
      const topic = topicForMessage(text, chat.modelTopic ?? topicFromHistory(chat.turns))
      chat.modelTopic = topic
      addTurn(chat, { id: randomUUID(), role: 'user', text }, trace)
      publishChats()
      broadcast({ type: 'busy', chatId: chat.id, busy: true })
      const snapshot = trace && voiceMemory.get(trace)
      if (trace) voiceMemory.delete(trace)
      const chatWorkspace = resolve(workspace, chat.id)
      mkdirSync(chatWorkspace, { recursive: true })
      let generation
      const answer = await runAction({
        request: text, chat, ask: handleAsk, projectAsk: askCodex,
        getMemory: () => memoryContext(text, active.signal, trace, snapshot),
        input: { history: chat.turns, cwd: chatWorkspace, signal: active.signal, voice: message.mode === 'voice', trace,
          topic, onModelSelected: (profile) => { generation = profile } },
      })
      if (active.signal.aborted) return
      addTurn(chat, { id: randomUUID(), role: 'sofia', text: answer.slice(0, 16_000), device, replyTo, generation }, trace)
      void notifications.send('A Sofia respondeu. Toque para abrir a Sofia.')
    } catch (err) {
      if (!active.signal.aborted) broadcast({ type: 'error', chatId: chat.id, message: err.message })
    } finally {
      answered?.()
      chats.active.delete(chat.id)
      publishChats()
      broadcast({ type: 'busy', chatId: chat.id, busy: false })
    }
  }

  const server = createServer(async (request, response) => {
    const { origin, device, owner } = requestInfo(request)
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Frame-Options', 'DENY')
    const json = (status, data) => response.writeHead(status, { 'Content-Type': CONTENT_TYPES['.json'] }).end(JSON.stringify(data))
    if (!origin) return json(403, { error: 'Endereço indisponível.' })
    let pathname
    try { pathname = decodeURIComponent(new URL(request.url, origin).pathname) } catch {
      return json(400, { error: 'Endereço inválido.' })
    }

    if (pathname.startsWith('/api/')) {
      const isPost = request.method === 'POST'
      const acceptedContent = pathname === '/api/transcribe' ? /^audio\/wav(?:\s*;|$)/i : /^application\/json(?:\s*;|$)/i
      if (isPost && (request.headers.origin !== origin ||
        !acceptedContent.test(request.headers['content-type'] ?? ''))) {
        return json(403, { error: 'Origem inválida.' })
      }
      try {
        if (pathname === '/api/session' && request.method === 'GET') {
          return json(200, { authorized: Boolean(device), owner, device })
        }
        if (pathname === '/api/pair' && isPost && origin === tunnel.origin) {
          const { code } = await readJson(request)
          if (!pairedCode || pairedCode.expires < Date.now() || code !== pairedCode.value) {
            return json(403, { error: 'Link expirado ou já utilizado. Gere outro na Sofia do PC.' })
          }
          pairedCode = null
          const token = secret()
          for (const [id, expiration] of Object.entries(state.devices)) {
            if (expiration <= Date.now()) {
              delete state.devices[id]
              delete state.subscriptions[id]
            }
          }
          state.devices[fingerprint(token)] = Date.now() + COOKIE_LIFETIME * 1000
          persist()
          response.setHeader('Set-Cookie', 'sofia_session=' + token + '; Max-Age=' + COOKIE_LIFETIME +
            '; Path=/; HttpOnly; Secure; SameSite=Strict')
          return json(200, { authorized: true })
        }
        if (!device) return json(401, { error: 'Pareie este aparelho a partir do aplicativo no PC.' })
        if (pathname === '/api/performance') {
          if (isPost) return json(200, { recorded: performance.recordClient(device, await readJson(request)) })
          if (request.method === 'GET' && owner) return json(200, performance.summary())
          return json(403, { error: 'Abra o aplicativo no PC para consultar as métricas.' })
        }
        if (pathname === '/api/voice/settings') {
          if (!owner) return json(403, { error: 'Abra o aplicativo no PC para configurar a voz.' })
          if (isPost) voiceSettings.save(await readJson(request))
          if (request.method === 'GET' || isPost) return json(200, voiceSettings.status())
        }
        if (pathname === '/api/transcribe' && isPost) {
          const trace = performance.get(device, request.headers['x-sofia-trace'], true)
          const httpDone = trace?.start('stt_http_ms')
          const close = new AbortController()
          const abort = () => close.abort()
          response.once('close', abort)
          try {
            const uploaded = trace?.start('stt_upload_ms')
            const wave = await readBody(request, MAX_AUDIO_BYTES)
            uploaded?.()
            if (trace) {
              const snapshot = memoryContext.prepare(close.signal, trace)
                .catch(() => ({ status: 'unavailable' }))
              voiceMemory.set(trace, snapshot)
              const expiration = setTimeout(() => {
                if (voiceMemory.get(trace) === snapshot) voiceMemory.delete(trace)
              }, 45_000)
              expiration.unref()
            }
            const recognized = trace?.start('stt_server_ms')
            let text
            try { text = await transcribe(wave, close.signal, trace) } finally { recognized?.() }
            if (!response.destroyed) return json(200, { text })
            return
          } finally {
            httpDone?.()
            response.off('close', abort)
          }
        }
        if (pathname === '/api/pair-link' && isPost && owner) {
          const publicOrigin = await tunnel.start(localOrigin)
          pairedCode = { value: secret(), expires: Date.now() + PAIR_CODE_MS }
          const url = publicOrigin + '/#parear=' + pairedCode.value
          return json(200, { url, qr: await qr.toDataURL(url, { width: 220, margin: 2 }) })
        }
        if (pathname === '/api/notifications' && request.method === 'GET') {
          return json(200, { publicKey: notifications.publicKey })
        }
        if (pathname === '/api/notifications/subscribe' && isPost) {
          notifications.subscribe(device, await readJson(request))
          return json(200, { ok: true })
        }
        if (pathname === '/api/notifications/unsubscribe' && isPost) {
          notifications.unsubscribe(device)
          return json(200, { ok: true })
        }
        if (pathname === '/api/notifications/test' && isPost) {
          const delivered = await notifications.send('As notificações da Sofia estão ativas.', device)
          return json(delivered ? 200 : 409, { ok: delivered, error: delivered ? undefined : 'Ative as notificações neste aparelho primeiro.' })
        }
        if (pathname === '/api/speak' && isPost) {
          const trace = performance.get(device, request.headers['x-sofia-trace'])
          if (!speakingRequests.has(device) && speakingRequests.size >= 4) {
            return json(429, { error: 'Aguarde a voz terminar.' })
          }
          const { text, preview } = await readJson(request)
          if (preview !== true && (typeof text !== 'string' || !text.trim() || text.length > MAX_MESSAGE)) {
            return json(400, { error: 'Texto da voz inválido.' })
          }
          const close = new AbortController()
          speakingRequests.get(device)?.abort()
          speakingRequests.set(device, close)
          const abort = () => close.abort()
          response.once('close', abort)
          const streamAudio = request.headers.accept === 'application/x-ndjson'
          const synthesized = trace?.start('tts_server_ms')
          let firstFrame = trace?.start('tts_first_frame_server_ms')
          try {
            const onAudio = streamAudio ? async (audio) => {
              close.signal.throwIfAborted()
              firstFrame?.()
              firstFrame = undefined
              if (!response.headersSent) response.writeHead(200, {
                'Content-Type': 'application/x-ndjson',
                'Cache-Control': 'no-store, no-transform',
                'X-Accel-Buffering': 'no',
              })
              if (!response.write(JSON.stringify({ audio: audio.toString('base64') }) + '\n')) {
                await once(response, 'drain', { signal: close.signal })
              }
            } : undefined
            let audio
            if (preview === true) {
              audio = readFileSync(resolve(filesRoot, 'sofia-voice-preview.wav'))
              await onAudio?.(audio)
            } else {
              audio = await speakWithRecovery({ text, signal: close.signal, onAudio,
                credentials: voiceSettings.credentials, speakLocally: voice.speak, trace })
            }
            if (!response.destroyed) {
              if (streamAudio) response.end()
              else response.writeHead(200, { 'Content-Type': 'audio/wav' }).end(audio)
            }
            return
          } catch (error) {
            if (!response.headersSent) throw error
            if (!response.destroyed) response.end(JSON.stringify({ error: error.message }) + '\n')
            return
          } finally {
            synthesized?.()
            response.off('close', abort)
            if (speakingRequests.get(device) === close) speakingRequests.delete(device)
          }
        }
        return json(404, { error: 'Ação indisponível.' })
      } catch (err) {
        if (!response.destroyed) return json(400, { error: err.message })
        return
      }
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Método inválido.' })
    const file = resolve(filesRoot, '.' + (pathname === '/' ? '/index.html' : pathname))
    const contentType = CONTENT_TYPES[extname(file)]
    if (!file.startsWith(filesRoot + sep) || !contentType) return json(404, { error: 'Arquivo indisponível.' })
    let stats
    try { stats = statSync(file) } catch { return json(404, { error: 'Arquivo indisponível.' }) }
    if (!stats.isFile()) return json(404, { error: 'Arquivo indisponível.' })
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': stats.size })
    if (request.method === 'HEAD') return response.end()
    const stream = createReadStream(file)
    stream.on('error', () => response.destroy())
    stream.pipe(response)
  })

  server.on('upgrade', (request, socket, head) => {
    const { origin, device } = requestInfo(request)
    if (!device || request.url !== '/sofia' || request.headers.origin !== origin || stopping) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      client.on('error', () => client.terminate())
      send(client, { ...chatFrame(chats.first(), 'ready'), chats: chats.summary() })
      client.on('message', (raw) => void onMessage(client, raw, device))
    })
  })
  await new Promise((ready, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', ready)
  })
  localOrigin = 'http://127.0.0.1:' + server.address().port
  performance.ready()
  void voice.warm()
  return {
    origin: localOrigin,
    ownerToken,
    close() {
      stopping = true
      for (const turn of chats.active.values()) turn.abort()
      for (const playback of speakingRequests.values()) playback.abort()
      voice.close()
      tunnel.close()
      for (const client of sockets.clients) client.terminate()
      sockets.close()
      return new Promise((done) => server.close(done))
    },
  }
}
