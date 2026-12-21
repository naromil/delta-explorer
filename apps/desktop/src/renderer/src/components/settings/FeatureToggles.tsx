import { useState } from 'react'
import { announceFeatures, useFeatures, type Features } from '../../hooks/useFeatures'

const FEATURE_ROWS: ReadonlyArray<{
  key: keyof Features
  setting: 'chatEnabled' | 'lookupEnabled'
  label: string
  on: string
  off: string
}> = [
  {
    key: 'chat',
    setting: 'chatEnabled',
    label: 'Plain chat',
    on: 'The plain chat view is in the sidebar',
    off: 'Hidden; Chat and Canvas are where you ask'
  },
  {
    key: 'lookup',
    setting: 'lookupEnabled',
    label: 'Look-up',
    on: 'The look-up hotkey opens a popup anywhere',
    off: 'No hotkey is bound and the tray offers no look-up'
  }
]

/**
 * Plain chat and Look-up, both off by default. Each saves as a one-field patch, like the other
 * toggles, and announces itself so the sidebar follows without a reload.
 */
function FeatureToggles(): React.JSX.Element {
  const features = useFeatures()
  const [error, setError] = useState<string | null>(null)

  const change = async (row: (typeof FEATURE_ROWS)[number], next: boolean): Promise<void> => {
    const result = await window.api.saveSettings({ [row.setting]: next }).catch(() => null)
    if (!result?.success) {
      setError(result?.error ?? 'Failed to save settings.')
      return
    }
    setError(null)
    announceFeatures({ ...features, [row.key]: next })
  }

  return (
    <div className="settings-section">
      <label className="settings-label">Plain chat and Look-up</label>
      {FEATURE_ROWS.map((row) => (
        <label key={row.key} className="toggle-row">
          <input
            type="checkbox"
            className="toggle-input"
            checked={features[row.key]}
            onChange={(e) => void change(row, e.target.checked)}
          />
          <span className="toggle-track">
            <span className="toggle-thumb" />
          </span>
          <span className="toggle-label">
            {row.label}: {features[row.key] ? row.on : row.off}
          </span>
        </label>
      ))}
      <p className="settings-hint">
        Chat and Canvas are always there. Turn on Plain chat for the older view with one list of
        messages, and Look-up for a popup you can open over any window with a global hotkey.
      </p>
      {error && <p className="settings-hint settings-hint--notice">{error}</p>}
    </div>
  )
}

export default FeatureToggles
