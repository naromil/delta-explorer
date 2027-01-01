import HotkeyInput from '../../components/settings/HotkeyInput'
import GuidanceMarksToggle from '../../components/settings/GuidanceMarksToggle'
import BeliefNotesToggle from '../../components/settings/BeliefNotesToggle'
import FeatureToggles from '../../components/settings/FeatureToggles'
import BoardSettings from '../../components/settings/BoardSettings'
import { useFeatures } from '../../hooks/useFeatures'
import type { LookupContextMode, ThemeMode } from '../../../../shared/models'

interface GeneralTabProps {
  hotkey: string
  onHotkeyChange: (combo: string) => void
  hotkeyMode: 'global' | 'local'
  onHotkeyModeChange: (mode: 'global' | 'local') => void
  closeToTray: boolean
  onCloseToTrayChange: (value: boolean) => void
  lookupContextMode: LookupContextMode
  onLookupContextModeChange: (value: LookupContextMode) => void
  kbAutoMaintain: boolean
  onKbAutoMaintainChange: (value: boolean) => void
  theme: ThemeMode
  onThemeChange: (value: ThemeMode) => void
}

/** Settings that belong together under one heading, as on the Models tab. */
function SettingsGroup({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-group">
      <h3 className="settings-section-title">{title}</h3>
      {children}
    </section>
  )
}

function GeneralTab({
  hotkey,
  onHotkeyChange,
  hotkeyMode,
  onHotkeyModeChange,
  closeToTray,
  onCloseToTrayChange,
  lookupContextMode,
  onLookupContextModeChange,
  kbAutoMaintain,
  onKbAutoMaintainChange,
  theme,
  onThemeChange
}: GeneralTabProps): React.JSX.Element {
  const features = useFeatures()
  return (
    <>
      <SettingsGroup title="Appearance">
        <div className="settings-section">
          <label className="settings-label" htmlFor="theme-mode">
            Theme
          </label>
          <select
            id="theme-mode"
            className="settings-select"
            value={theme}
            onChange={(e) => onThemeChange(e.target.value as ThemeMode)}
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="system">Match system</option>
          </select>
        </div>
        <BoardSettings keys={['cardTextSize', 'motion', 'treeShape']} />
      </SettingsGroup>
      <SettingsGroup title="New cards">
        <BoardSettings keys={['defaultLength', 'expansionWidth', 'transformDefault']} />
      </SettingsGroup>
      <SettingsGroup title="Guidance">
        <GuidanceMarksToggle>
          <BoardSettings keys={['markDensity']} />
        </GuidanceMarksToggle>
        <BeliefNotesToggle />
      </SettingsGroup>
      <SettingsGroup title="Memory">
        <div className="settings-section">
          <label className="settings-label">Daily review</label>
          <label className="toggle-row">
            <input
              type="checkbox"
              className="toggle-input"
              checked={kbAutoMaintain}
              onChange={(e) => onKbAutoMaintainChange(e.target.checked)}
            />
            <span className="toggle-track">
              <span className="toggle-thumb" />
            </span>
            <span className="toggle-label">
              {kbAutoMaintain
                ? 'Your conversations are reviewed about once a day'
                : 'Reviewed only when you press Analyze now on the Memory page'}
            </span>
          </label>
          <p className="settings-hint">
            The assistant takes short private notes after an answer when something should change the
            next one. The daily review checks them against your conversations and keeps them in
            order, with the Memory Maintenance model, which must support tool calling.
          </p>
        </div>
      </SettingsGroup>
      <SettingsGroup title="Other ways to ask">
        <FeatureToggles onHotkeyMode={onHotkeyModeChange} />
        {features.lookup && (
          <>
            <HotkeyInput value={hotkey} onChange={onHotkeyChange} mode={hotkeyMode} />
            <div className="settings-section">
              <label className="settings-label" htmlFor="lookup-context-mode">
                Look-Up Context Source
              </label>
              <select
                id="lookup-context-mode"
                className="settings-select"
                value={lookupContextMode}
                onChange={(e) => onLookupContextModeChange(e.target.value as LookupContextMode)}
              >
                <option value="none">None (no automatic context)</option>
                <option value="clipboard">Clipboard (fallback to full-screen OCR)</option>
                <option value="fullscreen-ocr">Full-screen OCR</option>
              </select>
              <p className="settings-hint">
                None opens the look-up without capturing anything; paste text or an image manually
                with Ctrl+V if needed. Clipboard mode uses copied text or an image as context.
                Full-screen OCR captures the screen every time the hotkey is pressed.
              </p>
            </div>
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Window">
        <div className="settings-section">
          <label className="settings-label">Close to system tray</label>
          <label className="toggle-row">
            <input
              type="checkbox"
              className="toggle-input"
              checked={closeToTray}
              onChange={(e) => onCloseToTrayChange(e.target.checked)}
            />
            <span className="toggle-track">
              <span className="toggle-thumb" />
            </span>
            <span className="toggle-label">
              {closeToTray ? 'Closing hides to tray' : 'Closing quits the app'}
            </span>
          </label>
        </div>
      </SettingsGroup>
    </>
  )
}

export default GeneralTab
