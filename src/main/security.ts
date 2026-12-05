import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'

function sameDocument(source: string, target: URL): boolean {
  try {
    const url = new URL(source)
    return url.protocol === target.protocol && url.host === target.host && url.pathname === target.pathname
  } catch {
    return false
  }
}

export function isAppSender(event: IpcMainInvokeEvent, appWindow: BrowserWindow | null, entry: URL): boolean {
  return Boolean(appWindow && !appWindow.isDestroyed() &&
    event.sender === appWindow.webContents && event.senderFrame === event.sender.mainFrame &&
    event.senderFrame && sameDocument(event.senderFrame.url, entry))
}

export function secureWindow(window: BrowserWindow, entry: URL,
  isLegalAccepted: () => boolean, openLegalLink: (url: string) => void): void {
  const dev = entry.protocol === 'http:' || entry.protocol === 'https:'
  const allowedSocket = new URL(entry)
  allowedSocket.protocol = entry.protocol === 'https:' ? 'wss:' : 'ws:'
  const webContents = window.webContents
  const session = webContents.session

  session.webRequest.onBeforeRequest(({ url }, callback) => {
    try {
      const requested = new URL(url)
      const local = requested.protocol === 'file:' && requested.hostname === '' && !requested.pathname.startsWith('//')
      const devtools = requested.protocol === 'devtools:'
      const developmentServer = dev && (requested.origin === entry.origin ||
        requested.origin === allowedSocket.origin)
      callback({ cancel: !(local || devtools || developmentServer) })
    } catch {
      callback({ cancel: true })
    }
  })

  function fromApp(contents: WebContents | null, url: string | undefined, mainFrame: boolean): boolean {
    return Boolean(contents === webContents && mainFrame && url && sameDocument(url, entry))
  }

  session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    isLegalAccepted() && permission === 'media' && details.mediaType === 'audio' &&
    fromApp(contents, details.requestingUrl, details.isMainFrame))

  session.setPermissionRequestHandler((contents, permission, respond, details) => {
    const media = 'mediaTypes' in details ? details.mediaTypes : undefined
    respond(isLegalAccepted() && permission === 'media' && Boolean(media?.length && media.every((type) => type === 'audio')) &&
      fromApp(contents, details.requestingUrl, details.isMainFrame))
  })

  webContents.setWindowOpenHandler(({ url }) => {
    openLegalLink(url)
    return { action: 'deny' }
  })
  webContents.on('will-navigate', (event, url) => {
    if (!sameDocument(url, entry)) event.preventDefault()
  })
  webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame || !sameDocument(event.url, entry)) event.preventDefault()
  })
  webContents.on('will-redirect', (event) => event.preventDefault())
  webContents.on('will-attach-webview', (event) => event.preventDefault())
}
