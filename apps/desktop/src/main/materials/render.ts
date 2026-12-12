import { join } from 'path'
import { BrowserWindow, ipcMain } from 'electron'
import { is } from '@electron-toolkit/utils'
import type {
  MaterialsRenderJob,
  MaterialsRenderResult,
  RenderedPage,
  RenderedRect
} from '../../shared/materials-render'
import { guardWindowNavigation } from '../window-guards'

/* ---- Render window ----
 * PDFs and images are turned into pictures by Chromium, in a hidden, sandboxed window
 * that loads the app bundle with `?role=render`. That keeps PDF parsing out of the main
 * process and needs no native canvas addon. The window exists only while it has work:
 * it must not keep the app alive or count as one of the user's windows.
 */

const RENDER_TIMEOUT_MS = 45_000
const IDLE_CLOSE_MS = 30_000

export interface RenderedMaterial {
  pageCount: number
  pages: RenderedPage[]
  /** For a visual: where it was drawn in the render window. */
  rect?: RenderedRect
  /** For a web page: its title. */
  title?: string
}

interface PendingJob {
  resolve: (result: RenderedMaterial) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

let renderWindow: BrowserWindow | null = null
let ready: Promise<BrowserWindow> | null = null
let markReady: ((window: BrowserWindow) => void) | null = null
let idleTimer: NodeJS.Timeout | undefined
let listening = false
let nextJobId = 1
const pending = new Map<number, PendingJob>()

/** True for the hidden window, which is never one of the user's windows. */
export function isRenderWindow(window: BrowserWindow): boolean {
  return window === renderWindow
}

function failPending(message: string): void {
  for (const [id, job] of pending) {
    clearTimeout(job.timer)
    job.reject(new Error(message))
    pending.delete(id)
  }
}

function closeWhenIdle(): void {
  clearTimeout(idleTimer)
  if (pending.size > 0) return
  idleTimer = setTimeout(() => {
    if (pending.size === 0 && renderWindow && !renderWindow.isDestroyed()) renderWindow.destroy()
  }, IDLE_CLOSE_MS)
}

/** For when the user's last window goes: the hidden one must not keep the app running. */
export function closeRenderWindow(): void {
  if (renderWindow && !renderWindow.isDestroyed()) renderWindow.destroy()
}

/** Only the render window may answer: any other window sending these is ignored. */
function listen(): void {
  if (listening) return
  listening = true
  ipcMain.on('materials-render-ready', (event) => {
    if (renderWindow && event.sender === renderWindow.webContents) markReady?.(renderWindow)
  })
  ipcMain.on('materials-render-result', (event, result: MaterialsRenderResult) => {
    if (!renderWindow || event.sender !== renderWindow.webContents) return
    const job = pending.get(result?.id)
    if (!job) return
    pending.delete(result.id)
    clearTimeout(job.timer)
    if (result.ok) {
      job.resolve({
        pageCount: result.pageCount,
        pages: result.pages,
        ...(result.rect ? { rect: result.rect } : {}),
        ...(result.title ? { title: result.title } : {})
      })
    } else job.reject(new Error(result.error))
    closeWhenIdle()
  })
}

function openRenderWindow(): Promise<BrowserWindow> {
  if (ready && renderWindow && !renderWindow.isDestroyed()) return ready
  listen()
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      devTools: false,
      // A window that is never shown would otherwise have its timers and frames throttled.
      backgroundThrottling: false
    }
  })
  renderWindow = window
  guardWindowNavigation(window)
  ready = new Promise<BrowserWindow>((resolve) => {
    markReady = resolve
  })
  const gone = (): void => {
    if (renderWindow !== window) return
    renderWindow = null
    ready = null
    markReady = null
    clearTimeout(idleTimer)
    failPending('The document could not be rendered.')
  }
  window.on('closed', gone)
  window.webContents.on('render-process-gone', () => {
    if (!window.isDestroyed()) window.destroy()
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (is.dev && rendererUrl) void window.loadURL(`${rendererUrl}?role=render`)
  else
    void window.loadFile(join(__dirname, '../renderer/index.html'), { query: { role: 'render' } })
  return ready
}

/** Renders pages of a PDF, or one image, to JPEGs plus their text. Rejects with a plain message. */
export async function renderMaterial(
  job: Omit<MaterialsRenderJob, 'id'>
): Promise<RenderedMaterial> {
  clearTimeout(idleTimer)
  const id = nextJobId++
  const result = new Promise<RenderedMaterial>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('Rendering took too long.'))
      closeWhenIdle()
    }, RENDER_TIMEOUT_MS)
    pending.set(id, { resolve, reject, timer })
  })
  const window = await Promise.race([openRenderWindow(), result.then(() => null)])
  if (window && !window.isDestroyed() && pending.has(id)) {
    window.webContents.send('materials-render', { ...job, id } satisfies MaterialsRenderJob)
  }
  return result
}

/** The render window is made this tall for a visual, so a long one is drawn whole. */
const VISUAL_WINDOW = { width: 640, height: 2000 }

export interface RenderedVisual {
  /** What drew and what did not, for the model. */
  text: string
  /** A PNG as base64, or undefined when the window gave back no picture. */
  image?: string
}

/** The visual being drawn and captured; the next waits for it (see `renderVisual`). */
let visualTurn: Promise<unknown> = Promise.resolve()

/**
 * Draws a visual block the way a canvas card does and takes a picture of it (#117 step 6), so
 * the model can look at the card it is writing. Rejects with a plain message.
 *
 * One at a time: the render window holds a single drawing, and the picture is taken after the
 * drawing job answers, so a second visual drawn in between (a model may call the tool twice in
 * one step, or two canvas answers may look at once) would be captured in the first one's place.
 */
export function renderVisual(markdown: string, stage: number): Promise<RenderedVisual> {
  const turn = visualTurn.then(() => drawAndCapture(markdown, stage))
  visualTurn = turn.catch(() => undefined)
  return turn
}

async function drawAndCapture(markdown: string, stage: number): Promise<RenderedVisual> {
  const window = await openRenderWindow()
  if (!window.isDestroyed()) {
    const [width, height] = window.getContentSize()
    if (width !== VISUAL_WINDOW.width || height !== VISUAL_WINDOW.height) {
      window.setContentSize(VISUAL_WINDOW.width, VISUAL_WINDOW.height)
    }
  }
  const drawn = await renderMaterial({
    kind: 'visual',
    data: new Uint8Array(),
    firstPage: 1,
    lastPage: 1,
    images: true,
    markdown,
    stage
  })
  const text = drawn.pages[0]?.text ?? ''
  const rect = drawn.rect
  if (!rect || !renderWindow || renderWindow.isDestroyed() || rect.width < 1 || rect.height < 1) {
    return { text }
  }
  const image = await renderWindow.webContents.capturePage({
    x: Math.max(0, rect.x),
    y: Math.max(0, rect.y),
    width: Math.min(rect.width, VISUAL_WINDOW.width),
    height: Math.min(rect.height, VISUAL_WINDOW.height)
  })
  closeWhenIdle()
  return image.isEmpty() ? { text } : { text, image: image.toPNG().toString('base64') }
}
