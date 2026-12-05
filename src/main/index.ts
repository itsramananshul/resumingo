import { app, BrowserWindow, dialog, nativeTheme, shell, systemPreferences } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolvePackageDir } from '../core/paths'
import { createHandlers } from './handlers'
import { localDocument } from './handlers/files'
import { loadLegal } from './handlers/legal'
import { installIpc, sendAppEvent } from './ipc'
import { secureWindow } from './security'
import { deferServices } from './services'

// Resolve Electron's existing data directory before changing the display name.
app.setName('Resume Tailor')
app.getPath('userData')
app.setName('Resumingo')
app.enableSandbox()
app.commandLine.appendSwitch('disable-background-networking')
if (!app.isPackaged && process.env.RESUME_TAILOR_FAKE_AUDIO === '1') {
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', join(app.getAppPath(), 'resources', 'test-audio', 'update_gpa.wav'))
}

let mainWindow: BrowserWindow | null = null

async function start(): Promise<void> {
  nativeTheme.themeSource = 'dark'
  const userData = app.getPath('userData')
  const appRoot = app.getAppPath()
  const licenseRoot = app.isPackaged ? process.resourcesPath : appRoot
  const legal = await loadLegal(userData, licenseRoot)
  const packageDir = resolvePackageDir({ appRoot, isPackaged: app.isPackaged, resourcesPath: process.resourcesPath })
  const localResources = app.isPackaged ? process.resourcesPath : join(appRoot, 'resources')
  const workspace = deferServices({
    packageDir, userData, mockDir: join(app.isPackaged ? process.resourcesPath : appRoot, 'mock'),
    bundledWhisper: process.platform === 'win32' ? join(localResources, 'whisper', 'cpu', 'whisper-cli.exe') : undefined,
    testAudio: join(localResources, 'test-audio', 'update_gpa.wav')
  }, (event) => sendAppEvent(mainWindow, event))
  if (legal.isAccepted()) await workspace.open()
  const devServer = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  const entry = devServer ? new URL(devServer) : pathToFileURL(join(__dirname, '../renderer/index.html'))
  if (devServer && entry.origin !== 'http://127.0.0.1:5173') {
    throw new Error('The development renderer must use the configured local Vite server.')
  }
  installIpc(createHandlers(workspace.services, {
    'dialog:openFile': async ({ title, filters, directory }) => {
      const options: Electron.OpenDialogOptions = { title, filters, properties: [directory ? 'openDirectory' : 'openFile'] }
      const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
      return result.canceled ? null : result.filePaths[0] ?? null
    },
    'dialog:saveFile': async ({ title, defaultPath }) => {
      const options = { title, defaultPath }
      const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
      return result.canceled ? null : result.filePath ?? null
    },
    'shell:openPath': async ({ path }) => {
      const error = await shell.openPath(await localDocument(path))
      if (error) throw new Error(error)
    }
  }, appRoot, legal, { licenseRoot, microphoneStatus: () => systemPreferences.getMediaAccessStatus('microphone'),
    quit: () => app.quit(), openWorkspace: workspace.open }), () => mainWindow, entry)

  async function createWindow(): Promise<void> {
    const window = new BrowserWindow({
      title: 'Resumingo',
      icon: join(app.isPackaged ? process.resourcesPath : appRoot, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      width: 1120,
      height: 760,
      minWidth: 720,
      minHeight: 520,
      backgroundColor: '#121317',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        partition: 'resume-tailor'
      }
    })
    window.on('page-title-updated', (event) => event.preventDefault())
    mainWindow = window
    secureWindow(window, entry, legal.isAccepted, (url) => {
      if (legal.canOpenLink(url)) void shell.openExternal(url).catch(() => {})
    })
    window.once('ready-to-show', () => window.show())
    window.on('closed', () => { if (mainWindow === window) mainWindow = null })
    await window.loadURL(entry.href)
  }

  await createWindow()
  app.on('activate', () => { if (!mainWindow) void createWindow().catch(startupError) })
}

function startupError(error: unknown): void {
  dialog.showErrorBox('Resumingo could not open', error instanceof Error ? error.message : String(error))
  app.quit()
}

void app.whenReady().then(start).catch(startupError)
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
