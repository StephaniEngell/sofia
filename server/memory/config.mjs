import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

export function isWithin(root, candidate) {
  const path = relative(root, candidate)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

export async function vaultSettings(dataDirectory, signal) {
  const config = await readFile(join(dataDirectory, 'memory.json'), { encoding: 'utf8', signal })
  const settings = JSON.parse(config.replace(/^\uFEFF/, ''))
  if (typeof settings?.vault !== 'string' || !isAbsolute(settings.vault)) {
    throw new Error('O caminho do Obsidian está inválido.')
  }
  return {
    root: await realpath(settings.vault),
    profile: typeof settings.profile === 'string' ? settings.profile.replaceAll('\\', '/') : '',
  }
}
