import { app, BrowserWindow, Menu, Tray, nativeImage, safeStorage, session } from 'electron'
import { join } from 'node:path'
import { startSofiaServer } from '../server/index.mjs'
import { configurePermissions } from './permissions.mjs'

app.setName('Sofia')
app.setAppUserModelId('local.sofia.assistant')
app.setPath('userData', join(app.getPath('appData'), 'Sofia'))
if (!app.requestSingleInstanceLock()) app.exit(0)

let window
let tray
let server
let quitting = false

app.on('second-instance', () => {
  window?.show()
  window?.focus()
})

app.whenReady().then(async () => {
  if (app.isPackaged) {
    const launch = { path: process.execPath, args: [] }
    const previous = app.getLoginItemSettings(launch).launchItems.some((item) =>
      item.name === 'electron.app.Electron' && item.scope === 'user' &&
      item.path.toLowerCase() === launch.path.toLowerCase(),
    )
    app.setLoginItemSettings({ ...launch, openAtLogin: true, name: 'Sofia' })
    if (previous) app.setLoginItemSettings({ ...launch, openAtLogin: false, name: 'electron.app.Electron' })
  }
  const files = join(app.getAppPath(), 'dist')
  const icon = nativeImage.createFromPath(join(files, 'sofia-192.png'))
  server = await startSofiaServer({
    files, dataDirectory: app.getPath('userData'), port: Number(process.env.SOFIA_PORT) || 47177,
    speechDirectory: app.isPackaged ? join(process.resourcesPath, 'speech') : undefined,
    voiceStorage: safeStorage,
  })
  const browserSession = session.defaultSession
  await browserSession.cookies.set({
    url: server.origin, name: 'sofia_session', value: server.ownerToken, httpOnly: true, sameSite: 'strict',
  })
  configurePermissions(browserSession, server.origin)

  window = new BrowserWindow({
    title: 'Sofia', width: 1440, height: 900, minWidth: 540, minHeight: 650,
    backgroundColor: '#060a12', icon, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  window.removeMenu()
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(server.origin + '/')) event.preventDefault()
  })
  window.on('close', (event) => {
    if (!quitting) { event.preventDefault(); window.hide() }
  })

  tray = new Tray(icon.resize({ width: 24, height: 24 }))
  tray.setToolTip('Sofia')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir Sofia', click: () => { window.show(); window.focus() } },
    { label: 'Sair da Sofia', click: () => app.quit() },
  ]))
  tray.on('double-click', () => window.show())
  await window.loadURL(server.origin)
}).catch(async (error) => {
  console.error('[sofia] desktop startup failed:', error)
  const { dialog } = await import('electron')
  dialog.showErrorBox('Sofia', 'Não foi possível iniciar a Sofia.\n\n' + error.message)
  app.quit()
})

app.on('before-quit', (event) => {
  if (!quitting && server) {
    event.preventDefault()
    quitting = true
    void server.close().finally(() => app.quit())
  }
})
