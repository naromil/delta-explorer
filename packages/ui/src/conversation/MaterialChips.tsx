import type { MaterialRef } from '@delta/core/materials'

interface MaterialChipsProps {
  items: readonly MaterialRef[]
  /** Takes one item off the conversation: its answers stop reading it. */
  onRemove: (id: string) => void
  className?: string
}

/**
 * "Reading: ch3.pdf ×": the files and folders dropped on a canvas or a chat, which its answers
 * may read (T77, #143). Shown where that conversation is asked, in the canvas's bottom bar and
 * above the chat box; nothing when none was dropped.
 */
function MaterialChips({
  items,
  onRemove,
  className
}: MaterialChipsProps): React.JSX.Element | null {
  if (items.length === 0) return null
  return (
    <div
      className={`material-chips${className ? ` ${className}` : ''}`}
      role="list"
      aria-label="Files and folders the assistant reads here"
    >
      <span className="material-chips-label" aria-hidden="true">
        Reading:
      </span>
      {items.map((item) => (
        <span
          key={item.id}
          role="listitem"
          className="material-chip"
          title={
            item.text !== undefined
              ? 'A copy goes with every question here. Drop the file again to update it.'
              : `${item.kind === 'folder' ? 'Folder' : 'File'} dropped here: answers here may read it`
          }
        >
          <span className="material-chip-label">
            {item.kind === 'folder' ? `${item.name}/` : item.name}
          </span>
          <button
            type="button"
            aria-label={`Stop reading ${item.name}`}
            title="Stop reading it here"
            onClick={() => onRemove(item.id)}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  )
}

export default MaterialChips
