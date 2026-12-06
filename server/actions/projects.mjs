import { access, readFile, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { vaultSettings } from '../memory/config.mjs'
import { folded } from './intent.mjs'

export async function projectCatalog(dataDirectory) {
  const vault = await vaultSettings(dataDirectory).catch(() => null)
  const appConfig = await readFile(join(dataDirectory, 'actions.json'), 'utf8').then(JSON.parse).catch(() => null)
  const roots = Array.isArray(appConfig?.projectRoots) ? appConfig.projectRoots : [homedir(), ...(vault ? [dirname(vault.root)] : [])]
  const found = new Map()
  for (const root of roots) {
    if (typeof root !== 'string' || !isAbsolute(root)) continue
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || /(?:^|[- ])backup$/i.test(entry.name)) continue
      const path = join(root, entry.name)
      if (!await access(join(path, '.git')).then(() => true, () => false)) continue
      const canonical = await realpath(path)
      const alias = folded(basename(canonical))
      if (!found.has(alias)) found.set(alias, { id: alias, title: entry.name, path: canonical })
    }
  }
  return [...found.values()]
}
