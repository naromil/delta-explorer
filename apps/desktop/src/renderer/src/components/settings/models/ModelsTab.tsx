import { useState } from 'react'
import { generateConnectionId, providerRegistry } from '../../../../../shared/models'
import type {
  Connection,
  ModelConfig,
  ProviderType,
  RoleAssignment,
  RoleId,
  WebSearchConfig
} from '../../../../../shared/models'
import { startingModel } from '../../../../../shared/model-catalog'
import type { ModelCatalogState } from '../../../../../shared/model-catalog'
import RoleRow, { ROLE_DEFS_ORDERED } from './RoleRow'
import ConnectionCard from './ConnectionCard'
import WebSearchSection from './WebSearchSection'

interface ModelsTabProps {
  modelConfig: ModelConfig
  catalog: ModelCatalogState
  catalogLoading: boolean
  onRefreshCatalog: () => void
  onUpdateRole: (roleId: RoleId, updates: Partial<RoleAssignment>) => void
  onUpdateConnection: (connId: string, updates: Partial<Connection>) => void
  onAddConnection: (connection: Connection) => void
  onDeleteConnection: (connId: string) => void
  onUpdateWebSearch: (updates: Partial<WebSearchConfig>) => void
  /** Given while no connection exists: the demo model answers until then (T151). */
  onTryDemo?: () => void
}

function describeCatalogStatus(catalog: ModelCatalogState): string {
  if (!catalog.catalog) {
    return catalog.error ? `Model list unavailable — ${catalog.error}` : 'Model list unavailable'
  }
  const total = Object.values(catalog.catalog.providers).reduce(
    (count, models) => count + (models?.length ?? 0),
    0
  )
  const updated = new Date(catalog.catalog.fetchedAt).toLocaleDateString()
  const offline = catalog.error ? ' · showing cached copy' : ''
  return `${total} models from models.dev · updated ${updated}${offline}`
}

/**
 * Model to probe with: an assigned role model for this connection, else the one a role would
 * start with on it.
 */
function probeModelFor(
  conn: Connection,
  modelConfig: ModelConfig,
  catalog: ModelCatalogState
): string | undefined {
  for (const { id } of ROLE_DEFS_ORDERED) {
    const assignment = modelConfig.roles[id]
    if (assignment.connectionId === conn.id && assignment.model) return assignment.model
  }
  return startingModel(catalog.catalog, conn.providerType) || undefined
}

function ModelsTab({
  modelConfig,
  catalog,
  catalogLoading,
  onRefreshCatalog,
  onUpdateRole,
  onUpdateConnection,
  onAddConnection,
  onDeleteConnection,
  onUpdateWebSearch,
  onTryDemo
}: ModelsTabProps): React.JSX.Element {
  const [addProviderType, setAddProviderType] = useState<ProviderType>('google-ai-studio')

  const handleAdd = (): void => {
    const def = providerRegistry[addProviderType]
    const conn: Connection = {
      id: generateConnectionId(),
      label: def.label,
      providerType: addProviderType,
      apiKey: ''
    }
    if (def.defaultBaseUrl) conn.baseUrl = def.defaultBaseUrl
    if (addProviderType === 'ollama') conn.host = 'http://localhost:11434'
    onAddConnection(conn)
    // From here on the demo model no longer answers, so an assistant with no connection takes this
    // one. The memory's model stays the user's choice: it works on its own, about once a day.
    if (!modelConfig.roles.chat.connectionId) {
      onUpdateRole('chat', {
        connectionId: conn.id,
        model: startingModel(catalog.catalog, addProviderType)
      })
    }
  }

  return (
    <>
      {/* ---- No model yet: what answers meanwhile ---- */}
      {onTryDemo && (
        <div className="settings-section">
          <h3 className="settings-section-title">No model yet</h3>
          <div className="settings-inline">
            <p className="settings-inline-hint">
              Add a connection below for real answers. Until then a demo model answers with a few
              fixed texts, so you can try everything first.
            </p>
            <button className="btn btn--sm" onClick={onTryDemo}>
              Try the demo
            </button>
          </div>
        </div>
      )}

      {/* ---- Connections Section ---- */}
      <div className="settings-section">
        <h3 className="settings-section-title">Connections</h3>

        {Object.values(modelConfig.connections).length === 0 && (
          <p className="settings-empty-note">No connections yet. Add one below.</p>
        )}

        {Object.values(modelConfig.connections).map((conn) => (
          <ConnectionCard
            key={conn.id}
            connection={conn}
            probeModel={probeModelFor(conn, modelConfig, catalog)}
            onUpdate={onUpdateConnection}
            onDelete={onDeleteConnection}
          />
        ))}

        {/* Add connection */}
        <div className="settings-add-row">
          <select
            className="settings-select settings-select--grow"
            value={addProviderType}
            onChange={(e) => setAddProviderType(e.target.value as ProviderType)}
          >
            {(Object.keys(providerRegistry) as ProviderType[]).map((pt) => (
              <option key={pt} value={pt}>
                {providerRegistry[pt].label}
              </option>
            ))}
          </select>
          <button className="btn btn--primary" onClick={handleAdd}>
            Add Connection
          </button>
        </div>
      </div>

      {/* ---- Catalog status ---- */}
      <div className="settings-section">
        <div className="settings-inline">
          <p className="settings-inline-hint">{describeCatalogStatus(catalog)}</p>
          <button className="btn btn--sm" onClick={onRefreshCatalog} disabled={catalogLoading}>
            {catalogLoading ? 'Refreshing…' : 'Refresh models'}
          </button>
        </div>
      </div>

      {/* ---- Roles Section ---- */}
      <div className="settings-section">
        <h3 className="settings-section-title">Roles</h3>
        {ROLE_DEFS_ORDERED.map(({ id, def }) => (
          <RoleRow
            key={`${id}-${modelConfig.roles[id].connectionId ?? 'none'}-${catalog.catalog?.fetchedAt ?? 'offline'}`}
            roleId={id}
            roleDef={def}
            assignment={modelConfig.roles[id]}
            modelConfig={modelConfig}
            catalog={catalog}
            onConnectionChange={(roleId, connectionId) => {
              const conn = connectionId ? modelConfig.connections[connectionId] : null
              onUpdateRole(roleId, {
                connectionId,
                model: startingModel(catalog.catalog, conn?.providerType)
              })
            }}
            onModelChange={(roleId, model) => onUpdateRole(roleId, { model })}
          />
        ))}
      </div>

      <WebSearchSection webSearch={modelConfig.webSearch} onChange={onUpdateWebSearch} />
    </>
  )
}

export default ModelsTab
