import { app, BrowserWindow, clipboard, ipcMain, globalShortcut, Tray, Menu } from 'electron'
import type { WebContents } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { unregisterGlobalShortcutPortal } from './services/global-shortcut'
import { installLocalShortcut } from './services/local-shortcut'
import {
  loadAppSettings,
  applyAppSettings,
  registerHotkey,
  currentCloseToTray,
  currentLookupEnabled,
  onAppConfigChanged,
  registerConfigIpcHandlers,
  DEFAULT_HOTKEY,
  loadWebSearchConfig
} from './config'
import { handleHotkeyPressed } from './lookup/lookup'
import { cancelOCR } from './lookup/capture'
import { callProviderStream } from './provider'
import type { AgentTools, ProviderMessage, RequestKind } from './provider'
import { IMAGES_UNSUPPORTED_ERROR, fitImagesToSupport, modelImageSupport } from './image-support'
import type { RoleId } from '../shared/models'
import {
  lookupSessions,
  animateGrowSession,
  registerLookupIpcHandlers,
  LOOKUP_GROWN_WIDTH,
  LOOKUP_GROWN_HEIGHT
} from './lookup/window'
import { sendToSession } from './lookup/state'
import type { LookupSession } from './lookup/state'
import { setMainWindow, getMainWindow, clearMainWindow } from './main-window'
import { applyContextBudget } from './context-budget'
import { exportConversationToFile, renderConversationMarkdown } from './conversation-export'
import { loadWindowState, trackWindowState } from './window-state'
import { generateConversationTitle } from './conversation-title'
import { generateGuidance, generateAnswerTitle } from './guidance'
import { keepReading, withReading } from './answer-reading'
import { generateTransform } from './transform'
import { recordBeliefFeedback } from './beliefs'
import type { ChatRecord, ConversationState, ConversationTarget } from '@delta/core/conversation'
import { buildConversationTitle } from '@delta/core/conversation'
import { prepareTransferredState } from './transfer'
import { guardWindowNavigation } from './window-guards'
import { installEditMenu } from './edit-menu'
import {
  createChunkBatcher,
  isConversationRecord,
  isConversationState,
  parseProviderMessages
} from './streaming'
import {
  saveConversation,
  loadConversation,
  deleteConversation,
  listConversations,
  markConversationKbFed,
  listUnfedConversations,
  onConversationListChanged,
  searchConversations
} from './conversations'
import { registerKbIpcHandlers } from './kb/handlers'
import { registerMemoryIpcHandlers } from './memory/handlers'
import { startKbAutoMaintenance, stopKbAutoMaintenance } from './kb/maintenance'
import { broadcastNoteReplies } from './kb/note-reply-tool'
import { forgetConversation, migrateLegacyKbPrompt } from './kb/store'
import { registerModelCatalogIpcHandlers } from './services/model-catalog'
import { registerUpdateCheckIpcHandlers } from './services/update-check'
import { memoryAgentFor, withAutoLoadedMemories } from './memory/tools'
import { closeRenderWindow, isRenderWindow } from './materials/render'
import { withMaterials } from './materials/tools'
import { withWeb } from './web/tools'
import { parseMaterialIds } from './materials/grants'
import { withCanvasTools } from './canvas-tools'
import type { CanvasToolOptions } from './canvas-tools'
import { withToolActivity } from './tool-activity'

interface ActiveStream {
  controller: AbortController
  /** The webContents that started the request; only it may cancel it. */
  senderId: number
}

/** In-flight provider streams, keyed by requestId, so the UI can stop them. */
const activeStreams = new Map<string, ActiveStream>()

/* ---- App lifecycle ---- */
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      return
    }
    createWindow()
  })

  app.whenReady().then(async () => {
    electronApp.setAppUserModelId('com.deltaexplorer')

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    /* Chat streaming: send a message */
    ipcMain.on('chat-send', (event, payload: unknown) => {
      const request = parseStreamPayload(payload)
      if (!request) return
      const { requestId } = request
      const sender = event.sender
      const fitted = fitImagesToSupport(request.messages, modelImageSupport(ASSISTANT_ROLE))
      if (!fitted) {
        safeSend(sender, 'chat-error', { requestId, error: IMAGES_UNSUPPORTED_ERROR })
        return
      }
      const finalMessages = applyContextBudget(fitted, ASSISTANT_ROLE)
      void streamToSender(
        sender,
        requestId,
        finalMessages,
        ASSISTANT_ROLE,
        {
          chunk: (delta) => safeSend(sender, 'chat-chunk', { requestId, delta }),
          done: (text) => safeSend(sender, 'chat-response', { requestId, text }),
          cancelled: (text) =>
            safeSend(sender, 'chat-response', { requestId, text, cancelled: true }),
          failed: (error) => safeSend(sender, 'chat-error', { requestId, error }),
          activity: (label) => safeSend(sender, 'chat-activity', { requestId, label })
        },
        withWeb(
          withMaterials(
            request.canvas
              ? withCanvasTools(
                  memoryAgentFor('answer'),
                  { ...request.canvas, preview: modelImageSupport(ASSISTANT_ROLE) !== 'no' },
                  (card) => safeSend(sender, 'chat-card', { requestId, card })
                )
              : memoryAgentFor('answer'),
            modelImageSupport(ASSISTANT_ROLE),
            request.materials
          ),
          modelImageSupport(ASSISTANT_ROLE),
          finalMessages,
          loadWebSearchConfig()
        ),
        'answer'
      )
    })

    /* Whether the assistant's model reads images; the composer asks before attaching. */
    ipcMain.handle('chat-image-support', () => modelImageSupport(ASSISTANT_ROLE))

    /* Passages of the answer that ends `messages` worth exploring; `[]` when off or failed. */
    ipcMain.handle('chat-guidance', (event, messages: unknown, requestId: unknown) =>
      generateGuidance(messages, (label) =>
        safeSend(event.sender, 'chat-notes', { requestId, label })
      )
    )
    ipcMain.handle('chat-answer-title', (_event, answer: unknown) => generateAnswerTitle(answer))
    ipcMain.handle('chat-transform', (event, request: unknown, requestId: unknown) =>
      generateTransform(
        request,
        (text) => safeSend(event.sender, 'chat-transform-text', { requestId, text }),
        (card) => safeSend(event.sender, 'chat-transform-card', { requestId, card })
      )
    )

    /* Expand or Silence on a Delta mark that named a belief; `false` when belief notes are off. */
    ipcMain.handle('belief-feedback', (_event, payload: unknown) => recordBeliefFeedback(payload))

    /* Chat streaming: expand a word/excerpt */
    ipcMain.on('chat-expand', (event, payload: unknown) => {
      const request = parseStreamPayload(payload)
      if (!request) return
      const { requestId } = request
      const sender = event.sender
      const fitted = fitImagesToSupport(request.messages, modelImageSupport(ASSISTANT_ROLE))
      if (!fitted) {
        safeSend(sender, 'chat-expand-chunk', { requestId, error: IMAGES_UNSUPPORTED_ERROR })
        return
      }
      // A model that cannot use the tools still gets the auto-loaded notes.
      const agent = withWeb(
        withMaterials(
          request.canvas
            ? withCanvasTools(
                memoryAgentFor('answer'),
                {
                  ...request.canvas,
                  expansion: true,
                  preview: modelImageSupport(ASSISTANT_ROLE) !== 'no'
                },
                (card) => safeSend(sender, 'chat-card', { requestId, card })
              )
            : memoryAgentFor('answer'),
          modelImageSupport(ASSISTANT_ROLE),
          request.materials
        ),
        modelImageSupport(ASSISTANT_ROLE),
        fitted,
        loadWebSearchConfig()
      )
      const messages = applyContextBudget(
        agent ? fitted : withAutoLoadedMemories(fitted),
        ASSISTANT_ROLE
      )
      void streamToSender(
        sender,
        requestId,
        messages,
        ASSISTANT_ROLE,
        {
          chunk: (delta) => safeSend(sender, 'chat-expand-chunk', { requestId, delta }),
          done: (text) => safeSend(sender, 'chat-expand-chunk', { requestId, text, done: true }),
          cancelled: (text) =>
            safeSend(sender, 'chat-expand-chunk', { requestId, text, done: true, cancelled: true }),
          failed: (error) => safeSend(sender, 'chat-expand-chunk', { requestId, error }),
          activity: (label) => safeSend(sender, 'chat-activity', { requestId, label })
        },
        agent,
        'expand'
      )
    })

    /** Stop a provider stream started by chat-send/chat-expand. */
    ipcMain.on('chat-cancel', (event, requestId: string) => {
      const stream = activeStreams.get(requestId)
      // Only the window that started the request may stop it.
      if (stream && stream.senderId === event.sender.id) stream.controller.abort()
    })

    /* Lookup: trigger window grow on first ask */
    ipcMain.on('lookup-trigger-grow', (event) => {
      const session = lookupSessions.find((s) => s.window.webContents.id === event.sender.id)
      if (session && !session.grown) {
        sendToSession(session, 'lookup-grow', LOOKUP_GROWN_WIDTH, LOOKUP_GROWN_HEIGHT)
        animateGrowSession(session, LOOKUP_GROWN_WIDTH, LOOKUP_GROWN_HEIGHT)
        session.grown = true
      }
    })

    /* Lookup: transfer conversation to chat window */
    ipcMain.on(
      'lookup-transfer',
      async (event, payload: { state: ConversationState; conversationId?: string }) => {
        const session = lookupSessions.find((s) => s.window.webContents.id === event.sender.id)
        if (!isConversationState(payload?.state)) {
          if (session) sendToSession(session, 'ai-error', 'Could not transfer this conversation.')
          return
        }
        const { state } = payload
        const conversationId =
          typeof payload.conversationId === 'string' ? payload.conversationId : undefined

        // Single boundary: finalise in-flight frames before persisting or
        // forwarding, and fold the screen context into a user turn.
        const transferred = prepareTransferredState(state)

        const now = new Date().toISOString()
        const existing = conversationId ? await loadConversation(conversationId) : null
        const id = existing?.id ?? conversationId ?? crypto.randomUUID()
        const createdAt = existing?.createdAt ?? now
        const firstUserTurn = transferred.turns.find((turn) => turn.role === 'user')
        const title = existing?.title || buildConversationTitle(firstUserTurn?.content ?? '')
        const record: ChatRecord = {
          id,
          title,
          createdAt,
          updatedAt: now,
          source: 'chat',
          state: { turns: transferred.turns },
          kbFed: existing?.kbFed ?? false
        }

        // Persist before closing anything: a failed write leaves the popup open
        // with its error shown, so the user can retry instead of losing the chat.
        try {
          await saveConversation(record)
        } catch (err) {
          if (session) sendToSession(session, 'ai-error', formatStreamError(err))
          return
        }

        if (session && !session.window.isDestroyed()) session.window.close()

        deliverConversation({
          state: transferred,
          conversationId: id,
          conversationTitle: title,
          conversationCreatedAt: createdAt
        })
      }
    )

    /* Conversation persistence */
    ipcMain.handle('conversation-save', async (event, record: unknown) => {
      if (!isConversationRecord(record)) throw new Error('Invalid conversation record.')
      const session = lookupSessions.find((s) => s.window.webContents.id === event.sender.id)
      if (session) session.conversationId = record.id
      // Renderer autosaves must not clobber the KB-fed flag owned by main.
      await saveConversation(record, { preserveKbFed: true })
    })
    ipcMain.handle('conversation-load', async (_event, id: string) => {
      return await loadConversation(id)
    })
    ipcMain.handle('conversation-delete', async (event, id: string) => {
      // A popup still writing this record would bring it back with its next save.
      const holder = lookupHolding(id)
      if (holder && holder.window.webContents.id !== event.sender.id) holder.window.close()
      await deleteConversation(id)
      if (forgetConversation(id)) broadcastNoteReplies()
    })
    ipcMain.handle('conversation-list', async () => {
      return await listConversations()
    })
    onConversationListChanged(broadcastConversationListChanged)
    ipcMain.on('conversation-open', (_event, target: unknown) => {
      if (isConversationTarget(target)) void openConversationWindow(target)
    })
    ipcMain.handle('conversation-search', async (_event, query: string) => {
      return await searchConversations(typeof query === 'string' ? query : '')
    })
    ipcMain.handle('conversation-list-unfed', async () => {
      return await listUnfedConversations()
    })
    ipcMain.handle('conversation-kb-fed', async (_event, id: string) => {
      await markConversationKbFed(id)
    })
    /* A model-written title from the first message; `null` keeps the one cut from it. */
    ipcMain.handle('conversation-generate-title', async (_event, firstMessage: unknown) =>
      typeof firstMessage === 'string' ? await generateConversationTitle(firstMessage) : null
    )
    ipcMain.handle('conversation-export', async (_event, id: unknown) => {
      if (typeof id !== 'string' || id.length === 0) {
        return { ok: false, error: 'Invalid conversation id.' }
      }
      return await exportConversationToFile(id)
    })

    /* The whole conversation as markdown on the clipboard, as Export would write it. */
    ipcMain.handle('conversation-copy', async (_event, id: unknown) => {
      const record = typeof id === 'string' && id.length > 0 ? await loadConversation(id) : null
      if (!record) return { ok: false, error: 'Conversation not found.' }
      clipboard.writeText(renderConversationMarkdown(record))
      return { ok: true }
    })

    registerConfigIpcHandlers() // includes provider-models and provider-test
    registerLookupIpcHandlers()
    migrateLegacyKbPrompt()
    registerKbIpcHandlers()
    registerMemoryIpcHandlers()
    registerModelCatalogIpcHandlers()
    registerUpdateCheckIpcHandlers()

    const settings = loadAppSettings()
    applyAppSettings(settings)
    if (settings.lookupEnabled) await registerStartupHotkey(settings.hotkey)

    createWindow()
    startKbAutoMaintenance()

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().every(isRenderWindow)) createWindow()
    })
  })
}

const QUIT_CLEANUP_TIMEOUT_MS = 2000
let quitCleanupDone = false

// Electron does not await async listeners, so hold the quit until the portal
// binding is released and the OCR worker thread has exited.
app.on('will-quit', (event) => {
  if (quitCleanupDone) return
  event.preventDefault()
  stopKbAutoMaintenance()
  globalShortcut.unregisterAll()
  const cleanup = Promise.allSettled([unregisterGlobalShortcutPortal(), cancelOCR()])
  // A hung D-Bus call or a long OCR job must never keep the app from quitting.
  const deadline = new Promise((resolve) => setTimeout(resolve, QUIT_CLEANUP_TIMEOUT_MS))
  void Promise.race([cleanup, deadline]).then(() => {
    quitCleanupDone = true
    app.quit()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

/* ---- Helpers ---- */

function formatStreamError(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/** Sends only while the renderer is alive; a closed popup must not throw mid-stream. */
function safeSend(sender: WebContents, channel: string, payload: unknown): void {
  if (sender.isDestroyed()) return
  sender.send(channel, payload)
}

/** Every window's lists of conversations (the sidebar's recents, the popup's history) refresh. */
function broadcastConversationListChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    win.webContents.send('conversation-list-changed')
  }
}

/** Chat, the look-up popup, the canvas and expansions all answer through one role. */
const ASSISTANT_ROLE: RoleId = 'chat'

interface StreamPayload {
  requestId: string
  messages: ProviderMessage[]
  /** A canvas card's answer or a canvas expansion's, which may add cards beside itself. */
  canvas?: CanvasToolOptions
  /** The ids of the files and folders dropped on the asking conversation (T77). */
  materials: string[]
}

function parseStreamPayload(payload: unknown): StreamPayload | null {
  if (typeof payload !== 'object' || payload === null) return null
  const raw = payload as Record<string, unknown>
  const messages = parseProviderMessages(raw.messages)
  if (typeof raw.requestId !== 'string' || raw.requestId === '' || !messages) return null
  const canvas = raw.canvas as Record<string, unknown> | undefined
  return {
    requestId: raw.requestId,
    messages,
    materials: parseMaterialIds(raw.materials),
    ...(typeof canvas === 'object' && canvas !== null
      ? { canvas: { explore: canvas.explore === true } }
      : {})
  }
}

interface StreamEvents {
  chunk: (delta: string) => void
  done: (text: string) => void
  cancelled: (partialText: string) => void
  failed: (error: string) => void
  /** A tool call began; the window shows it until text arrives. */
  activity: (label: string) => void
}

/**
 * Runs one cancellable provider stream for `sender`. Tokens are batched into
 * deltas; the final event always carries the full text, so a dropped or
 * discarded batch can never leave the renderer with a truncated answer.
 */
async function streamToSender(
  sender: WebContents,
  requestId: string,
  messages: ProviderMessage[],
  role: RoleId,
  events: StreamEvents,
  agent: AgentTools | undefined,
  kind: RequestKind
): Promise<void> {
  const controller = new AbortController()
  // A closed popup must stop the request instead of throwing on every send.
  const onDestroyed = (): void => controller.abort()
  sender.once('destroyed', onDestroyed)
  activeStreams.set(requestId, { controller, senderId: sender.id })
  const batcher = createChunkBatcher(events.chunk)
  // Text before the call goes out first, so a chunk the window receives always follows it.
  const read: string[] = []
  const reading = withReading(agent, (text) => read.push(text))
  const reported = withToolActivity(reading, (label) => {
    if (controller.signal.aborted) return
    batcher.flush()
    events.activity(label)
  })
  let fullResponse = ''
  try {
    for await (const chunk of callProviderStream(
      messages,
      role,
      controller.signal,
      reported,
      kind
    )) {
      fullResponse += chunk
      batcher.push(chunk)
    }
    batcher.stop()
    // Before the window hears that the answer is done, and asks for its guidance.
    keepReading(fullResponse, read)
    events.done(fullResponse)
  } catch (err) {
    batcher.stop()
    if (controller.signal.aborted) events.cancelled(fullResponse)
    else events.failed(formatStreamError(err))
  } finally {
    sender.removeListener('destroyed', onDestroyed)
    if (activeStreams.get(requestId)?.controller === controller) {
      activeStreams.delete(requestId)
    }
  }
}

/* ---- Tray ---- */
let tray: Tray | null = null
let isQuitting = false

app.on('before-quit', () => {
  isQuitting = true
})

/* ---- Look-up key ---- */

async function registerStartupHotkey(hotkey: string): Promise<void> {
  try {
    await registerHotkey(hotkey, handleHotkeyPressed)
  } catch (err) {
    // A corrupt/hand-edited hotkey must never prevent the window from opening.
    console.warn(`Failed to register hotkey "${hotkey}"; falling back to ${DEFAULT_HOTKEY}:`, err)
    try {
      await registerHotkey(DEFAULT_HOTKEY, handleHotkeyPressed)
    } catch (fallbackErr) {
      console.warn('Failed to register the fallback hotkey:', fallbackErr)
    }
  }
}

/* ---- Tray ---- */

/** The tray offers a look-up only while look-ups are switched on in Settings. */
function buildTrayMenu(): Menu {
  const lookupItems: Electron.MenuItemConstructorOptions[] = currentLookupEnabled
    ? [
        {
          label: 'New Look-up',
          click: () => {
            void handleHotkeyPressed().catch((err) => console.warn('Look-up failed:', err))
          }
        }
      ]
    : []
  return Menu.buildFromTemplate([
    ...lookupItems,
    {
      label: 'Show Delta Explorer',
      click: () => showMainWindow()
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.quit()
      }
    }
  ])
}

function createTray(): void {
  if (tray) return
  tray = new Tray(icon)
  tray.setToolTip('Delta Explorer')
  tray.setContextMenu(buildTrayMenu())
  onAppConfigChanged(() => tray?.setContextMenu(buildTrayMenu()))
  tray.on('click', () => showMainWindow())
}

/** Brings the current chat window forward, recreating it after a real close. */
function showMainWindow(): void {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) {
    // `createWindow`'s ready-to-show handler performs the show/focus.
    createWindow()
    return
  }
  win.show()
  win.focus()
}

/* ---- Main window ---- */
function createWindow(): BrowserWindow {
  const windowState = loadWindowState()
  const mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    ...(windowState.x !== undefined ? { x: windowState.x, y: windowState.y } : {}),
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      devTools: is.dev
    }
  })

  setMainWindow(mainWindow)
  trackWindowState(mainWindow, windowState)

  // In-app fallback for the look-up key: fires while this window has focus,
  // which is the only thing a terminal-launched dev run can offer.
  installLocalShortcut(mainWindow, handleHotkeyPressed)

  mainWindow.on('ready-to-show', () => {
    // Maximizing shows the window, so it waits until there is something to paint.
    if (windowState.maximized) mainWindow.maximize()
    mainWindow.show()
  })

  mainWindow.on('close', (event) => {
    if (currentCloseToTray && !isQuitting) {
      event.preventDefault()
      mainWindow.hide()
    }
  })

  // A hidden-to-tray window still exists; a closed one must not be handed out.
  mainWindow.on('closed', () => {
    clearMainWindow()
    if (BrowserWindow.getAllWindows().every(isRenderWindow)) closeRenderWindow()
  })

  guardWindowNavigation(mainWindow)
  installEditMenu(mainWindow)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  createTray()

  return mainWindow
}

function lookupHolding(id: string): LookupSession | undefined {
  return lookupSessions.find((s) => s.conversationId === id && !s.window.isDestroyed())
}

function isConversationTarget(value: unknown): value is ConversationTarget {
  const { id, source } = (value ?? {}) as Partial<ConversationTarget>
  return typeof id === 'string' && (source === 'chat' || source === 'lookup' || source === 'canvas')
}

/** Sends to the main window, creating one and waiting for its renderer when there is none. */
function sendToMainWindow(channel: string, payload: unknown): void {
  const existing = getMainWindow()
  if (existing && !existing.isDestroyed()) {
    showMainWindow()
    safeSend(existing.webContents, channel, payload)
    return
  }

  const win = createWindow()
  const deliver = (): void => {
    if (!win.isDestroyed()) safeSend(win.webContents, channel, payload)
  }
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', deliver)
  } else {
    deliver()
  }
}

/**
 * A look-up with its popup still open is raised rather than opened a second time:
 * two windows writing one record would overwrite each other's turns.
 */
async function openConversationWindow(target: ConversationTarget): Promise<void> {
  const holder = lookupHolding(target.id)
  if (holder) {
    holder.window.show()
    holder.window.focus()
    return
  }
  const { id, source } = target
  // Callers know a canvas by its id alone; the board it opens on is the record's (T100).
  const record = source === 'canvas' ? await loadConversation(id) : null
  const board = record?.source === 'canvas' ? record.canvas.board : undefined
  sendToMainWindow('conversation-open', { id, source, ...(board ? { board } : {}) })
}

interface ConversationDelivery {
  state: ConversationState
  conversationId: string
  conversationTitle: string
  conversationCreatedAt: string
}

/**
 * Hydrates the transferred conversation into the chat window. Without one, a
 * fresh window is created and receives the payload once its renderer loads.
 */
function deliverConversation(payload: ConversationDelivery): void {
  sendToMainWindow('chat-replace-conversation', payload)
}
