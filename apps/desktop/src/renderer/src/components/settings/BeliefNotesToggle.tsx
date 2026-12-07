import { useEffect, useState } from 'react'

/**
 * Belief notes on or off (experiment, #129). Saved on its own as a one-field patch, like the
 * guidance marks switch next to it. Off, no belief note is written or read.
 */
function BeliefNotesToggle(): React.JSX.Element {
  const [enabled, setEnabled] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api
      .loadSettings()
      .then((settings) => {
        if (!cancelled) setEnabled(settings.beliefNotes ?? false)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const change = async (next: boolean): Promise<void> => {
    setEnabled(next)
    const result = await window.api.saveSettings({ beliefNotes: next }).catch(() => null)
    if (result?.success) {
      setError(null)
      return
    }
    setEnabled(!next)
    setError(result?.error ?? 'Failed to save settings.')
  }

  return (
    <div className="settings-section">
      <label className="settings-label">Belief notes (experiment)</label>
      <label className="toggle-row">
        <input
          type="checkbox"
          className="toggle-input"
          checked={enabled}
          onChange={(e) => void change(e.target.checked)}
        />
        <span className="toggle-track">
          <span className="toggle-thumb" />
        </span>
        <span className="toggle-label">
          {enabled
            ? 'Delta marks push against what you said'
            : 'Delta marks guess a typical reader'}
        </span>
      </label>
      <p className="settings-hint">
        The memory review also notes what you said you expect or believe about what you are
        learning, and predictions you got wrong, always in your own quoted words, in the beliefs
        folder of your notes. A Delta mark then names the belief it pushes against, and expanding or
        silencing it updates that note. The notes stay on this computer like the rest of your
        memory.
      </p>
      {error && <p className="settings-hint settings-hint--notice">{error}</p>}
    </div>
  )
}

export default BeliefNotesToggle
