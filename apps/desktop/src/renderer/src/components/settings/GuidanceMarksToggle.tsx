import { useEffect, useState } from 'react'

/**
 * Guidance marks on or off. Saved on its own as a one-field patch, which `save-settings`
 * merges over the stored settings, so the rest of the General tab's autosave is untouched.
 * `children` are the settings of the marks themselves, shown only while there are marks.
 */
function GuidanceMarksToggle({ children }: { children?: React.ReactNode }): React.JSX.Element {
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
    <>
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
          A dashed outline marks a few short phrases of an answer: an Explore mark where there is
          more to learn about what you asked, a Delta mark where the passage opens onto something
          outside it. Hover one to expand it or silence it; both teach the memory what you know and
          want. The marks come with the answer&apos;s title, in one short request to the Assistant
          model.
        </p>
        {error && <p className="settings-hint settings-hint--notice">{error}</p>}
      </div>
      {enabled && children}
    </>
  )
}

export default GuidanceMarksToggle
