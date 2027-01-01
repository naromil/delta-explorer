import { useEffect, useState } from 'react'
import { DOWNLOAD_URL } from '../../../../shared/app-update'
import { announceUpdateCheckChanged, useAvailableUpdate } from '../../hooks/useAvailableUpdate'

/** The daily look for a newer version, on or off. Saved on its own, as a one-field patch. */
function UpdateCheckToggle(): React.JSX.Element {
  const [enabled, setEnabled] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api
      .loadSettings()
      .then((settings) => {
        if (!cancelled) setEnabled(settings.updateCheck ?? true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const change = async (next: boolean): Promise<void> => {
    setEnabled(next)
    const result = await window.api.saveSettings({ updateCheck: next }).catch(() => null)
    if (result?.success) {
      setError(null)
      announceUpdateCheckChanged()
      return
    }
    setEnabled(!next)
    setError(result?.error ?? 'Failed to save settings.')
  }

  return (
    <div className="settings-section">
      <label className="settings-label">New versions</label>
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
          {enabled ? 'The sidebar says when a newer version is out' : 'Never looked for'}
        </span>
      </label>
      <p className="settings-hint">
        About once a day the app reads the number of the newest release from GitHub. Nothing from
        your conversations or notes is sent, and nothing is downloaded or installed by itself.
      </p>
      {error && <p className="settings-hint settings-hint--notice">{error}</p>}
    </div>
  )
}

function AboutTab(): React.JSX.Element {
  const newer = useAvailableUpdate()
  return (
    <>
      <div className="settings-section">
        <h3 className="settings-section-title">Delta Explorer</h3>
        <p className="settings-about-text">
          Helps you ease into something new. Ask about it, expand the words you want to know more
          about, and set up your own order in the new field. It remembers how you learn, in notes
          you can read and correct, and answers through the model of your choice.
        </p>
        <p className="settings-hint">
          Version {__APP_VERSION__}
          {newer !== null && (
            <>
              {' · '}
              <a
                className="settings-about-link"
                href={DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Get version {newer}
              </a>
            </>
          )}
        </p>
      </div>
      <UpdateCheckToggle />
    </>
  )
}

export default AboutTab
