/* The job the main process hands the hidden render window, and what comes back. */

export interface MaterialsRenderJob {
  id: number
  /**
   * `visual`: a visual block drawn by the app's own renderer, for the model to look at.
   * `html`: a fetched web page turned into markdown (never displayed, no scripts run).
   */
  kind: 'pdf' | 'image' | 'visual' | 'html'
  /** For an image: its media type, which the decoder needs. */
  mediaType?: string
  data: Uint8Array
  /** 1-based and inclusive; ignored for an image. */
  firstPage: number
  lastPage: number
  /** False for a model that reads no images: only the text layer is extracted. */
  images: boolean
  /** For a visual: the markdown holding it, and how many times Next is pressed before. */
  markdown?: string
  stage?: number
  /** For a web page: its HTML, and the address it came from (links are resolved against it). */
  html?: string
  url?: string
}

/** The part of the render window a drawn visual covers, in CSS pixels. */
export interface RenderedRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RenderedPage {
  page: number
  /** The page's text layer; empty for a scan or an image. */
  text: string
  /** A JPEG as base64, when images were asked for. */
  image?: string
}

export type MaterialsRenderResult = { id: number } & (
  | { ok: true; pageCount: number; pages: RenderedPage[]; rect?: RenderedRect; title?: string }
  | { ok: false; error: string }
)
