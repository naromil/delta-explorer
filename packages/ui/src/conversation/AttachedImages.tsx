import type { ImageAttachment } from '@delta/core/attachments'
import { attachmentSrc } from '../lib/image-attachments'

/** The pictures waiting to be sent with a question, each with a × to take it off. */
export function AttachedImages({
  images,
  onRemove
}: {
  images: readonly ImageAttachment[]
  onRemove: (index: number) => void
}): React.JSX.Element | null {
  if (images.length === 0) return null
  return (
    <div className="composer-attachments">
      {images.map((image, index) => (
        <div key={index} className="composer-attachment">
          <img src={attachmentSrc(image)} alt={image.name} title={image.name} />
          <button
            type="button"
            className="composer-attachment-remove"
            aria-label={`Remove ${image.name}`}
            onClick={() => onRemove(index)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
