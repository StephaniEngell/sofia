import { open, readdir, realpath } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { isWithin, vaultSettings } from './config.mjs'
import { selectMemory } from './search.mjs'
export { writeVaultAction } from './write.mjs'

const MAX_NOTE_BYTES = 512 * 1024
const MAX_CACHED_NOTE_BYTES = 96 * 1024
const MAX_CACHED_NOTES = 256
const FILE_CONCURRENCY = 8
const EXCLUDED_TITLE = /(?:^|[\s_.-])(?:senhas?|passwords?|credenciais|credentials?|secrets?|segredos?)(?:[\s_.-]|$)/i

function scrubCredentials(text) {
  return text
    .replace(/-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/g, '[credencial omitida]')
    .replace(/\b(?:sk-(?:proj-)?[\w-]{20,}|gh[pousr]_[\w]{20,}|xox[baprs]-[\w-]{20,})\b/g, '[credencial omitida]')
    .replace(/^(\s*(?:[-*]\s+)?(?:senha|password|client[_ -]?secret|api[_ -]?key|access[_ -]?token)\s*[:=]\s*)[^\r\n]+/gim, '$1[credencial omitida]')
}

async function readNote(path, root, signal, cache) {
  signal?.throwIfAborted()
  const file = await open(path, 'r')
  try {
    const { size, dev, ino, mtimeMs, ctimeMs } = await file.stat()
    const version = [dev, ino, size, mtimeMs, ctimeMs].join(':')
    const cached = cache.get(path)
    if (cached?.version === version) return cached.note
    const buffer = Buffer.allocUnsafe(Math.min(size, MAX_NOTE_BYTES))
    const { bytesRead } = await file.read(buffer)
    const text = buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '')
    const excluded = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0].match(/^sofia:\s*false\s*$/im)
    const note = excluded ? null : { path: relative(root, path).split(sep).join('/'), text: scrubCredentials(text) }
    if (size <= MAX_CACHED_NOTE_BYTES) {
      cache.set(path, { version, note })
      if (cache.size > MAX_CACHED_NOTES) cache.delete(cache.keys().next().value)
    }
    return note
  } finally {
    await file.close()
  }
}

async function vaultNotes(root, signal, cache) {
  const notes = []
  const candidates = []
  const visited = new Set()
  async function scan(directory) {
    signal?.throwIfAborted()
    const resolved = await realpath(directory)
    if (!isWithin(root, resolved) || visited.has(resolved)) return
    visited.add(resolved)
    const entries = await readdir(resolved, { withFileTypes: true })
    for (const entry of entries) {
      signal?.throwIfAborted()
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || EXCLUDED_TITLE.test(entry.name)) continue
      const path = join(resolved, entry.name)
      try {
        if (entry.isDirectory()) await scan(path)
        if (entry.isFile() && /\.md$/i.test(entry.name)) candidates.push(path)
      } catch (error) {
        if (signal?.aborted || !['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error
      }
    }
  }
  await scan(root)
  let next = 0
  async function readCandidates() {
    while (next < candidates.length) {
      signal?.throwIfAborted()
      const candidate = candidates[next++]
      try {
        const path = await realpath(candidate)
        if (!isWithin(root, path)) continue
        const note = await readNote(path, root, signal, cache)
        if (note) notes.push(note)
      } catch (error) {
        if (signal?.aborted || !['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(FILE_CONCURRENCY, candidates.length) }, readCandidates))
  return notes.sort((left, right) => left.path.localeCompare(right.path, 'pt-BR'))
}

export function createObsidianMemory(dataDirectory) {
  let root
  let cache = new Map()
  async function prepare(signal, trace) {
    let settings
    const configRead = trace?.start('memory_config_ms')
    try {
      settings = await vaultSettings(dataDirectory, signal)
    } catch (error) {
      signal?.throwIfAborted()
      return error.code === 'ENOENT' ? null : { status: 'unavailable' }
    } finally {
      configRead?.()
    }
    if (root !== settings.root) {
      root = settings.root
      cache = new Map()
    }
    const scan = trace?.start('memory_files_ms')
    try {
      return { settings, notes: await vaultNotes(settings.root, signal, cache) }
    } catch {
      signal?.throwIfAborted()
      return { status: 'unavailable' }
    } finally {
      scan?.()
    }
  }

  async function contextFor(question, signal, trace, snapshot) {
    const prepared = await (snapshot ?? prepare(signal, trace))
    signal?.throwIfAborted()
    if (!prepared?.notes) return prepared
    const ranked = trace?.start('memory_rank_ms')
    try { return selectMemory(prepared.notes, prepared.settings.profile, question) } finally { ranked?.() }
  }
  contextFor.prepare = prepare
  return contextFor
}
