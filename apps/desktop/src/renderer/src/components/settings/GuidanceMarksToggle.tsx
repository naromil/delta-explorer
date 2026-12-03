import { useEffect, useState } from 'react'

/**
 * Guidance marks on or off. Saved on its own as a one-field patch, which `save-settings`
 * merges over the stored settings, so the rest of the General tab's autosave is untouched.
 */
function GuidanceMarksToggle(): React.JSX.Element {
  const [enabled, setEnabled] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api
      .loadSettings()
      .then((settings) => {
        if (!cancelled) setEnabled(settings.guidanceMarks ?? true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const change = async (next: boolean): Promise<void> => {
    setEnabled(next)
    const result = await window.api.saveSettings({ guidanceMarks: next }).catch(() => null)
    if (result?.success) {
      setError(null)
      return
    }
    setEnabled(!next)
    setError(result?.error ?? 'Failed to save settings.')
  }

  return (
    <div className="settings-section">
      <label className="settings-label">Guidance marks</label>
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
          {enabled ? 'Answers mark passages worth exploring' : 'Answers carry no marks'}
        </span>
      </label>
      <p className="settings-hint">
        After an answer in a chat or on the canvas, a dashed outline marks up to two passages: an
        Explore mark, where the material stops, or a Delta mark, where it pushes against what you
        might expect. Hover one to expand it or silence it; both teach the memory what you know and
        want. Each answer costs one extra short request to the Assistant model.
      </p>
      {error && <p className="settings-hint settings-hint--notice">{error}</p>}
    </div>
  )
}

export default GuidanceMarksToggle
