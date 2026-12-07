import { useRef, useState, useEffect, useCallback } from 'react'
import { useChatStreaming } from './hooks/useChatStreaming'
import { useUndoKeys } from './hooks/useUndoKeys'
import MemoryIndicator from './components/MemoryIndicator'
import {
  ContextMenu,
  ExpandPrompt,
  ExpandSelectionBar,
  ToolActivityContext,
  confirmAction,
  useExpansionContextMenu
} from '@delta/ui/conversation'
import { useStickToBottom } from '@delta/ui/lib/stick-to-bottom'
import Turn from './components/conversation/Turn'
import ConversationSearch from './components/conversation/ConversationSearch'
import { LOOKUP_DEFAULT_QUERY } from '@delta/core/prompts'

function readFileAsBase64(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const arr = new Uint8Array(reader.result as ArrayBuffer)
      let bin = ''
      for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i])
      resolve(btoa(bin))
    }
    reader.onerror = () => resolve(null)
    reader.readAsArrayBuffer(file)
  })
}

const OCR_READ_ERROR = "Couldn't read the pasted image."
const OCR_NO_TEXT_ERROR = 'No text was found in the pasted image.'
const OCR_FAILED_ERROR = 'Text recognition failed. Try pasting the image again.'

function LookupApp(): React.JSX.Element {
  const [grown, setGrown] = useState(false)
  const [contextText, setContextText] = useState('Waiting for context…')
  const [contextHint, setContextHint] = useState(true)
  const [flash, setFlash] = useState(false)
  const [ocrProcessing, setOcrProcessing] = useState(false)
  const [ocrError, setOcrError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const flashTimerRef = useRef<number | null>(null)
  const askRef = useRef<HTMLInputElement>(null)

  const {
    state,
    toolActivity,
    loading,
    contextReady,
    send,
    stop,
    retry,
    regenerate,
    editMessage,
    expand,
    retryExpansion,
    editExpansion,
    dismissExpansion,
    undo,
    redo,
    toggleHighlight,
    fold,
    unfold,
    setState,
    conversationId
  } = useChatStreaming({
    role: 'lookup',
    initial: { turns: [] },
    onGrown: () => {
      setGrown(true)
      setTimeout(() => askRef.current?.focus(), 360)
    }
  })

  const {
    ctxMenu,
    expandPrompt,
    selectionBar,
    notice,
    handleContextMenu,
    regenerateExpansion,
    removeExpansion,
    askAnotherExpansion,
    editExpansion: startEditingExpansion,
    pickExpansionAnswer,
    closeContextMenu,
    closeExpandPrompt,
    dismissNotice
  } = useExpansionContextMenu({
    turns: state.turns,
    onExpand: expand,
    onUnfold: unfold,
    onRetryExpansion: retryExpansion,
    onEditExpansion: editExpansion,
    onDismissExpansion: dismissExpansion,
    onHighlight: toggleHighlight
  })

  /* ---- Flash hint helper ---- */
  const flashHint = useCallback((msg?: string) => {
    if (msg) {
      setContextText(msg)
      setContextHint(true)
    }
    setFlash(false)
    requestAnimationFrame(() => setFlash(true))
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => setFlash(false), 600)
  }, [])

  /* ---- Clear pending flash timer on unmount ---- */
  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    }
  }, [])

  /* ---- Listeners ---- */
  useEffect(() => {
    window.api.lookupOnContext((status) => {
      if (status.status === 'ready') {
        setState((prev) => ({ ...prev, context: status.text }))
        if (status.text) {
          setContextText(status.text)
          setContextHint(false)
          flashHint()
        } else {
          setContextText(status.hint || '(No context)')
          setContextHint(true)
        }
      } else {
        setState((prev) => (prev.context ? { ...prev, context: '' } : prev))
        setContextText(status.hint || 'Processing…')
        setContextHint(true)
      }
    })

    window.api.lookupOnError((err) => {
      setState((prev) => (prev.context ? { ...prev, context: '' } : prev))
      setContextText(err)
      setContextHint(false)
    })

    /* Signal main that the renderer's IPC listeners are registered so
     * any pending context notification can be re-sent. */
    window.api.lookupReady()
  }, [setState, flashHint])

  /* ---- Focus input on mount ---- */
  useEffect(() => {
    askRef.current?.focus()
  }, [])

  /* ---- Grow transitions ---- */
  useEffect(() => {
    if (grown) {
      document.documentElement.style.transition = 'height 0.35s cubic-bezier(0.2, 0.8, 0.2, 1)'
      document.body.style.transition = 'height 0.35s cubic-bezier(0.2, 0.8, 0.2, 1)'
    }
  }, [grown])

  /* ---- Auto-scroll (follows the stream until the reader scrolls up) ---- */
  const { scrollRef, pin } = useStickToBottom(state.turns)

  /* ---- Keyboard ---- */
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        // A message editor claimed the key (it closes itself); the popup stays.
        if (e.defaultPrevented) return
        if (ctxMenu) {
          closeContextMenu()
          return
        }
        if (expandPrompt) {
          closeExpandPrompt()
          return
        }
        // As in chat and on a canvas card, Esc stops an answer first; the next one closes.
        if (loading) {
          e.preventDefault()
          stop()
          return
        }
        if (input.length > 0) {
          e.preventDefault()
          setInput('')
          return
        }
        e.preventDefault()
        window.api.lookupClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [ctxMenu, expandPrompt, closeContextMenu, closeExpandPrompt, input, loading, stop])

  useUndoKeys(undo, redo, !ctxMenu && !expandPrompt)

  /* ---- Paste ---- */
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent): void => {
      // A paste into the history search is a query, not new screen context.
      if (showHistory) return
      const cd = e.clipboardData
      if (!cd) return

      let imageItem: DataTransferItem | null = null
      for (let i = 0; i < cd.items.length; i++) {
        const it = cd.items[i]
        if (it.kind === 'file' && it.type.indexOf('image/') === 0) {
          imageItem = it
          break
        }
      }

      if (grown) {
        if (imageItem) {
          e.preventDefault()
          setOcrError(null)
          setOcrProcessing(true)
          const fail = (message: string): void => {
            setOcrProcessing(false)
            setOcrError(message)
          }
          const file = imageItem.getAsFile()
          if (!file) {
            fail(OCR_READ_ERROR)
            return
          }
          readFileAsBase64(file).then((b64) => {
            if (!b64) {
              fail(OCR_READ_ERROR)
              return
            }
            window.api
              .lookupOcrImage(b64)
              .then((result) => {
                if (result.error) {
                  fail(`Couldn't read text from the image: ${result.error}`)
                  return
                }
                if (!result.text.trim()) {
                  fail(OCR_NO_TEXT_ERROR)
                  return
                }
                setOcrProcessing(false)
                setInput((prev) => {
                  const el = askRef.current
                  const start = el?.selectionStart ?? prev.length
                  const end = el?.selectionEnd ?? prev.length
                  return prev.slice(0, start) + result.text + prev.slice(end)
                })
              })
              .catch(() => fail(OCR_FAILED_ERROR))
          })
        }
        return
      }

      e.preventDefault()
      if (imageItem) {
        const file = imageItem.getAsFile()
        if (file) {
          readFileAsBase64(file).then((b64) => {
            if (b64) window.api.lookupPasteImage(b64)
          })
        }
        return
      }

      const text = cd.getData('text/plain')
      if (text && text.trim()) {
        window.api.lookupPasteText(text)
      }
    }
    document.addEventListener('paste', handlePaste)
    return () => document.removeEventListener('paste', handlePaste)
  }, [grown, showHistory])

  /* ---- Input change tracking ---- */
  useEffect(() => {
    window.api.lookupInputChanged(input.length > 0)
  }, [input])

  /* ---- Send handler ---- */
  const handleSend = useCallback((): void => {
    const trimmed = input.trim()
    if (loading) return
    if (!contextReady) {
      flashHint('Context is still being prepared…')
      return
    }
    const text = trimmed || (state.context ? LOOKUP_DEFAULT_QUERY : '')
    if (text === '') return
    pin()
    setInput('')
    send(text)
  }, [input, loading, contextReady, state.context, send, flashHint, pin])

  /* ---- Retry / regenerate / edit, confirmed as in chat when later turns would go ---- */
  const handleRetry = useCallback(
    (turnId: number): void => {
      pin()
      retry(turnId)
    },
    [retry, pin]
  )

  const handleRegenerate = useCallback(
    (turnId: number): void => {
      const turns = state.turns
      const index = turns.findIndex((turn) => turn.id === turnId)
      if (index < 0) return
      const removed = turns.length - index - 1
      if (removed === 0) {
        pin()
        regenerate(turnId)
        return
      }
      void confirmAction({
        message: 'Regenerate this answer?',
        detail: `${removed} later message${removed === 1 ? '' : 's'} will be removed.`,
        confirmLabel: 'Regenerate'
      }).then((confirmed) => {
        if (!confirmed) return
        pin()
        regenerate(turnId)
      })
    },
    [state.turns, regenerate, pin]
  )

  const handleEditMessage = useCallback(
    async (turnId: number, content: string): Promise<boolean> => {
      const turns = state.turns
      const index = turns.findIndex((turn) => turn.id === turnId)
      if (index < 0) return false
      // The answer right after the edited message is always replaced; only a longer tail asks.
      const removed = turns.length - index - 1
      if (removed > 1) {
        const confirmed = await confirmAction({
          message: 'Resend this message?',
          detail: `${removed} later messages will be removed.`,
          confirmLabel: 'Resend'
        })
        if (!confirmed) return false
      }
      pin()
      editMessage(turnId, content)
      return true
    },
    [state.turns, editMessage, pin]
  )

  /* ---- Transfer to chat ---- */
  const handleTransfer = useCallback((): void => {
    window.api.lookupTransferToChat(state, conversationId ?? undefined)
  }, [state, conversationId])

  const isTransferDisabled = state.turns.length === 0 || loading

  /* ---- Visible turns (skip empty turns unless loading) ---- */
  const visibleTurns = state.turns.filter(
    (t) => t.content !== '' || (t.role === 'assistant' && loading)
  )

  return (
    <div className="lookup">
      <MemoryIndicator />
      {showHistory && (
        <ConversationSearch
          onSelect={(target) => window.api.openConversation(target)}
          onClose={() => setShowHistory(false)}
          canDelete={false}
        />
      )}
      <div className="lookup-header">
        <span>Delta Explorer</span>
        <div className="lookup-header-actions">
          {loading && (
            <button
              type="button"
              className="lookup-transfer-btn"
              onClick={stop}
              title="Stop (Esc)"
              aria-label="Stop (Esc)"
            >
              <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="lookup-transfer-btn"
            onClick={() => setShowHistory(true)}
            title="History"
            aria-label="Open history"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true">
              <path
                d="M12 7v5l3 2M21 12a9 9 0 11-9-9 9 9 0 019 9z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            className="lookup-transfer-btn"
            disabled={isTransferDisabled}
            onClick={handleTransfer}
            title="Send to chat"
            aria-label="Send conversation to chat"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path
                d="M12 4v16M4 12h16"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="lookup-close"
            aria-label="Close look-up"
            title="Close (Esc)"
            onClick={() => window.api.lookupClose()}
          >
            ✕
          </button>
        </div>
      </div>
      <div className="lookup-content">
        <div className="section-label">Context</div>
        <div
          id="extracted"
          role="status"
          aria-live="polite"
          className={`extracted${contextHint ? ' hint' : ''}${flash ? ' flash' : ''}`}
        >
          {contextText}
        </div>
        <div className="paste-tip">Ctrl+V to paste text or an image as context.</div>
        <div className="ask-wrap">
          <input
            ref={askRef}
            className="ask"
            type="text"
            placeholder="Ask Delta Explorer..."
            aria-label="Ask Delta Explorer"
            autoComplete="off"
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              setOcrError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (e.nativeEvent.isComposing) return
                e.preventDefault()
                handleSend()
              }
            }}
          />
          {ocrProcessing && (
            <div className="ocr-hint visible">Recognizing pasted image through OCR…</div>
          )}
          {ocrError && (
            <div className="ocr-hint ocr-error visible" role="alert">
              {ocrError}
            </div>
          )}
        </div>
        <div ref={scrollRef} className={`lookup-conversation${grown ? ' visible' : ''}`}>
          <ToolActivityContext.Provider value={toolActivity}>
            {visibleTurns.map((turn) => (
              <div
                key={turn.id}
                className="message-turn"
                data-turn-id={turn.id}
                onContextMenu={handleContextMenu}
              >
                <Turn
                  turn={turn}
                  loading={loading}
                  onFold={fold}
                  onUnfold={unfold}
                  onRetry={handleRetry}
                  onRegenerate={handleRegenerate}
                  onEdit={handleEditMessage}
                  onRetryExpansion={regenerateExpansion}
                  onEditExpansion={startEditingExpansion}
                  onDismissExpansion={removeExpansion}
                  onAskAnotherExpansion={askAnotherExpansion}
                  onPickExpansionAnswer={pickExpansionAnswer}
                />
              </div>
            ))}
          </ToolActivityContext.Provider>
        </div>
      </div>
      <ContextMenu state={ctxMenu} onClose={closeContextMenu} />
      <ExpandPrompt state={expandPrompt} onClose={closeExpandPrompt} />
      <ExpandSelectionBar state={selectionBar} />
      {notice ? (
        <div className="expand-notice" role="status" onClick={dismissNotice}>
          {notice}
        </div>
      ) : null}
    </div>
  )
}

export default LookupApp
