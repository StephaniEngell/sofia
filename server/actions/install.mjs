import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { folded } from './intent.mjs'

const run = promisify(execFile)
const KNOWN_APPS = new Map([
  ['vscode', 'Microsoft.VisualStudioCode'], ['vs code', 'Microsoft.VisualStudioCode'],
  ['visual studio code', 'Microsoft.VisualStudioCode'], ['git', 'Git.Git'],
  ['obsidian', 'Obsidian.Obsidian'], ['chrome', 'Google.Chrome'],
  ['google chrome', 'Google.Chrome'], ['firefox', 'Mozilla.Firefox'],
  ['vlc', 'VideoLAN.VLC'], ['7-zip', '7zip.7zip'], ['notepad++', 'Notepad++.Notepad++'],
])

export async function installProgram(name, signal) {
  if (process.platform !== 'win32') throw new Error('A instalação de programas está disponível no Windows.')
  const alias = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'winget.exe')
  const executable = await access(alias).then(() => alias, () => 'winget.exe')
  const id = KNOWN_APPS.get(folded(name)) ?? (/^[\w-]+(?:\.[\w-]+)+$/.test(name) ? name : null)
  const args = ['install', id ? '--id' : '--name', id ?? name, '--exact', '--source', 'winget',
    '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity', '--silent']
  try {
    await run(executable, args, { signal, windowsHide: true, timeout: 10 * 60_000, maxBuffer: 768_000 })
    return `A instalação de ${name} foi concluída no PC.`
  } catch (error) {
    signal?.throwIfAborted()
    if (error.code === 'ENOENT') throw new Error('O Gerenciador de Pacotes do Windows (WinGet) não está disponível neste PC.')
    const details = String(error.stdout ?? '') + String(error.stderr ?? '')
    if (/no package found|nenhum pacote encontrado|0x8a150014/i.test(details) || error.code === 2316632084) {
      throw new Error(`O WinGet não encontrou ${name} com esse nome. Diga o nome exato ou o ID do pacote.`)
    }
    if (/already installed|já instalado|no applicable upgrade/i.test(details)) return `${name} já está instalado no PC.`
    if (/elevat|administrator|administrador|cancel|denied|negado/i.test(details)) {
      throw new Error(`O Windows bloqueou a instalação de ${name}. Se aparecer uma solicitação de administrador, ela precisa ser aceita no PC.`)
    }
    throw new Error(`O WinGet não confirmou a instalação de ${name}. Código: ${error.code ?? 'desconhecido'}.`)
  }
}
