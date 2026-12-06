import { randomUUID } from 'node:crypto'
import { lstat, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isWithin, vaultSettings } from './config.mjs'

const MAX_STORAGE_TEXT = 20_000
const MAX_EXISTING_BYTES = 2 * 1024 * 1024

async function notePath(root, input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 260) {
    throw new Error('Informe o caminho Markdown da nota no Obsidian.')
  }
  const path = input.replaceAll('\\', '/').trim()
  if (!/\.md$/i.test(path) || path.split('/').some((part) =>
    !part || /^(?:\.|con(?:\.|$)|prn(?:\.|$)|aux(?:\.|$)|nul(?:\.|$)|(?:com|lpt)[1-9](?:\.|$))/i.test(part) ||
    /[<>:"|?*]|[. ]$/.test(part) || Array.from(part).some((character) => character.charCodeAt(0) < 32),
  )) throw new Error('Use um caminho Markdown dentro do vault.')
  const target = join(root, ...path.split('/'))
  const parent = await realpath(dirname(target))
  const full = join(parent, basename(target))
  if (!isWithin(root, full)) throw new Error('O destino da nota fica fora do vault.')
  const info = await lstat(full).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (info && (!info.isFile() || info.isSymbolicLink() || info.size > MAX_EXISTING_BYTES)) {
    throw new Error('A nota escolhida não é um arquivo Markdown editável pela Sofia.')
  }
  return { full, path, exists: Boolean(info) }
}

function newlines(text, separator) {
  return text.replace(/\r?\n/g, separator)
}

function textField(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_STORAGE_TEXT) {
    throw new Error('Informe o conteúdo que deseja guardar no Obsidian.')
  }
  return value
}

function nicknameText(note, nickname) {
  if (typeof nickname !== 'string' || !/^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,39}$/u.test(nickname)) {
    throw new Error('Informe como prefere ser chamada.')
  }
  const separator = note.includes('\r\n') ? '\r\n' : '\n'
  const preference = '**Como me chamar:** ' + nickname.normalize('NFC')
  const existing = /^\*\*Como me chamar:\*\*[^\r\n]*/m
  if (existing.test(note)) return note.replace(existing, () => preference)
  const heading = /^(?:\uFEFF)?# [^\r\n]+(?:\r?\n|$)/m.exec(note)
  const start = heading ? heading.index + heading[0].length : 0
  return note.slice(0, start) +
    (heading && !heading[0].endsWith('\n') ? separator : '') +
    (heading ? separator : '') + preference + separator + note.slice(start)
}

export async function writeVaultAction(dataDirectory, action, signal) {
  const { root, profile } = await vaultSettings(dataDirectory, signal)
  const destination = await notePath(root, action.kind === 'nickname' ? profile : action.path || 'Memória da Sofia.md')
  const existing = destination.exists ? await readFile(destination.full, { signal }) : null
  const before = existing?.toString('utf8') ?? ''
  const separator = before.includes('\r\n') ? '\r\n' : '\n'
  let after
  if (action.kind === 'nickname') {
    if (!existing) throw new Error('A nota de perfil não está disponível.')
    after = nicknameText(before, action.nickname)
  } else if (action.kind === 'append_note') {
    let gap = ''
    if (before && !before.endsWith(separator + separator)) gap = before.endsWith(separator) ? separator : separator + separator
    after = before + gap + newlines(textField(action.text).trim(), separator) + separator
  } else if (action.kind === 'edit_note') {
    const original = newlines(textField(action.before), separator)
    const position = before.indexOf(original)
    if (!existing || position < 0 || before.indexOf(original, position + original.length) >= 0) {
      throw new Error('O trecho a editar precisa aparecer uma única vez na nota.')
    }
    const replacement = newlines(textField(action.text), separator)
    after = before.slice(0, position) + replacement + before.slice(position + original.length)
  } else {
    throw new Error('Ação de Obsidian inválida.')
  }
  signal?.throwIfAborted()
  if (before !== after) {
    if (!existing) {
      await writeFile(destination.full, after, { flag: 'wx', signal })
    } else {
      const temporary = join(dirname(destination.full), '.sofia-' + randomUUID() + '.tmp')
      try {
        const file = await open(temporary, 'wx')
        try { await file.writeFile(after) } finally { await file.close() }
        const current = await readFile(destination.full, { signal })
        if (!existing.equals(current)) throw new Error('A nota mudou durante a edição. Envie o pedido novamente.')
        await rename(temporary, destination.full)
      } finally {
        await rm(temporary, { force: true })
      }
    }
  }
  return { path: destination.path, created: !existing, changed: before !== after }
}
