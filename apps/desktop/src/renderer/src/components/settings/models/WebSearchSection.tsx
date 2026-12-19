import { DEFAULT_WEB_SEARCH } from '../../../../../shared/models'
import type { WebSearchConfig, WebSearchService } from '../../../../../shared/models'

interface WebSearchSectionProps {
  webSearch: WebSearchConfig | undefined
  onChange: (updates: Partial<WebSearchConfig>) => void
}

const OPTIONS: { value: WebSearchService; label: string; hint: string }[] = [
  {
    value: 'model',
    label: "The model's own",
    hint: 'Models that search by themselves do: of those set up here, only Claude Code can.'
  },
  {
    value: 'exa',
    label: 'Exa',
    hint: 'Every model can search, whichever provider answers. Exa bills its searches to your Exa key.'
  },
  {
    value: 'off',
    label: 'Off',
    hint: 'No model searches. Links in the conversation can still be read.'
  }
]

/** Where web searches come from, set apart from the model provider (#186). */
function WebSearchSection({ webSearch, onChange }: WebSearchSectionProps): React.JSX.Element {
  const current = webSearch ?? DEFAULT_WEB_SEARCH
  const option = OPTIONS.find((entry) => entry.value === current.service) ?? OPTIONS[0]
  return (
    <div className="settings-section">
      <h3 className="settings-section-title">Web search</h3>
      <div className="settings-field">
        <select
          className="settings-select"
          aria-label="Web search"
          value={option.value}
          onChange={(e) => onChange({ service: e.target.value as WebSearchService })}
        >
          {OPTIONS.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
        <p className="settings-hint">{option.hint}</p>
      </div>
      {current.service === 'exa' && (
        <div className="settings-field">
          <label className="settings-label settings-label--sm">Exa API Key</label>
          <div className="settings-inline">
            {/* As for connections: the stored key never reaches the renderer. */}
            <input
              type="password"
              className="settings-input"
              value={current.apiKey ?? ''}
              onChange={(e) =>
                onChange({
                  apiKey: e.target.value === '' && current.hasApiKey ? undefined : e.target.value
                })
              }
              placeholder={
                current.hasApiKey ? 'Key saved. Type to replace it.' : 'Enter your Exa API key…'
              }
            />
            {current.hasApiKey && !current.apiKey && (
              <button
                className="btn btn--sm"
                onClick={() => onChange({ apiKey: '', hasApiKey: false })}
              >
                Remove
              </button>
            )}
          </div>
          {!current.hasApiKey && !current.apiKey && (
            <p className="settings-hint settings-hint--notice">
              Without a key nothing searches. Get one at dashboard.exa.ai.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export default WebSearchSection
