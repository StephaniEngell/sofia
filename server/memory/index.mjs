import { open, readdir, realpath } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { isWithin, vaultSettings } from './config.mjs'
import { selectMemory } from './search.mjs'
export { writeVaultAction } from './write.mjs'

const MAX_NOTE_BYTES = 512 * 1024
const EXCLUDED_TITLE = /(?:^|[\s_.-])(?:senhas?|passwords?|credenciais|credentials?|secrets?|segredos?)(?:[\s_.-]|$)/i

function scrubCredentials(text) {
  return text
    .replace(/-----BEGIN [^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n]*PRIVATE KEY-----|$)/g, '[credencial omitida]')
    .replace(/\b(?:sk-(?:proj-)?[\w-]{20,}|gh[pousr]_[\w]{20,}|xox[baprs]-[\w-]{20,})\b/g, '[credencial omitida]')
    .replace(/^(\s*(?:[-*]\s+)?(?:senha|password|client[_ -]?secret|api[_ -]?key|access[_ -]?token)\s*[:=]\s*)[^\r\n]+/gim, '$1[credencial omitida]')
}

async function readMarkdown(path, signal) {
  signal?.throwIfAborted()
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const buffer = Buffer.allocUnsafe(Math.min(size, MAX_NOTE_BYTES))
    const { bytesRead } = await file.read(buffer)
    return buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '')
  } finally {
    await file.close()
  }
}

async function vaultNotes(root, signal) {
  const notes = []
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
        if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue
        const target = await realpath(path)
        if (!isWithin(root, target)) continue
        const text = await readMarkdown(target, signal)
        if (/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0].match(/^sofia:\s*false\s*$/im)) continue
        notes.push({ path: relative(root, target).split(sep).join('/'), text: scrubCredentials(text) })
      } catch (error) {
        if (signal?.aborted || !['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error
      }
    }
  }
  await scan(root)
  return notes.sort((left, right) => left.path.localeCompare(right.path, 'pt-BR'))
}

export function createObsidianMemory(dataDirectory) {
  return async function contextFor(question, signal) {
    let settings
    try {
      settings = await vaultSettings(dataDirectory, signal)
    } catch (error) {
      signal?.throwIfAborted()
      return error.code === 'ENOENT' ? null : { status: 'unavailable' }
    }
    try {
      return selectMemory(await vaultNotes(settings.root, signal), settings.profile, question)
    } catch {
      signal?.throwIfAborted()
      return { status: 'unavailable' }
    }
  }
}
