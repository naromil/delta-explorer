import 'katex/dist/katex.min.css'
import './assets/base.css'

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { Markdown } from '@delta/ui/conversation'
import type { RenderedRect } from '../../shared/materials-render'

/*
 * Runs in the hidden render window (#117 step 6): draws a visual block with the same renderer
 * and styles as a canvas card, so the model can look at what it wrote before keeping it. The
 * main process captures the part of the window this reports.
 */

/** A visual card's width on the canvas, so the picture is what the user would see. */
const CARD_WIDTH = 560
const NO_MOTION =
  '.visual-preview *, .visual-preview *::before, .visual-preview *::after { transition: none !important; animation: none !important; }'

let root: Root | null = null
let host: HTMLElement | null = null

const noop = (): void => undefined

function frames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number): void => {
      if (left <= 0) resolve()
      else requestAnimationFrame(() => step(left - 1))
    }
    step(count)
  })
}

function mount(): { root: Root; host: HTMLElement } {
  if (root && host) return { root, host }
  const style = document.createElement('style')
  style.textContent = `${NO_MOTION} .visual-preview { position: absolute; left: 0; top: 0; box-sizing: border-box; width: ${CARD_WIDTH}px; padding: 14px 16px; background: var(--surface-1); color: var(--text-1); }`
  document.head.append(style)
  // What moves by script stands at its place at once too, so a stage is captured as it ends.
  document.documentElement.toggleAttribute('data-still', true)
  host = document.createElement('div')
  host.className = 'visual-preview'
  document.body.style.margin = '0'
  document.body.append(host)
  root = createRoot(host)
  return { root, host }
}

/** What drew and what did not, in words for the model. */
function describe(host: HTMLElement, stage: number): string {
  const visuals = [...host.querySelectorAll<HTMLElement>('.md-visual')].filter(
    (element) => !element.parentElement?.closest('.md-visual')
  )
  if (visuals.length === 0) {
    return 'No visual block was found: the content has no fenced block in one of the visual languages, so it shows as text or code.'
  }
  return visuals
    .map((element, index) => {
      const kind = /md-visual--(\w+)/.exec(element.className)?.[1] ?? 'visual'
      const asText = element.querySelector(':scope > .md-visual-source') !== null
      const panels = element.querySelectorAll('.md-visual-panel > .md-visual-source').length
      const parts = element.querySelectorAll('.md-scene-component-body > .md-visual-source').length
      const progress = element.querySelector('.md-visual-progress')?.textContent?.trim()
      const narration = element.querySelector('.md-scene-narration')?.textContent?.trim()
      const notes = [
        asText
          ? 'it did not draw: nothing in it reads in its syntax, so the reader sees its text'
          : 'it drew',
        panels > 0 ? `${panels} of its diagrams did not draw and show their text` : '',
        parts > 0 ? `${parts} of its element diagrams did not draw and show their text` : '',
        progress ? `stepping: ${progress}${narration ? ` (${narration})` : ''}` : '',
        stage > 0 && !progress ? 'it has no stages to step through' : ''
      ].filter(Boolean)
      return `Visual ${index + 1} (${kind}): ${notes.join('; ')}.`
    })
    .join('\n')
}

/** Draws `markdown`, presses Next `stage` times, and reports where it is and what drew. */
export async function drawVisual(
  markdown: string,
  stage: number
): Promise<{ text: string; rect: RenderedRect }> {
  const { root, host } = mount()
  flushSync(() =>
    root.render(
      <div className="message-content">
        <Markdown
          source={markdown}
          expansions={[]}
          onFold={noop}
          onUnfold={noop}
          renderExpansion={() => null}
        />
      </div>
    )
  )
  await document.fonts.ready
  await frames(2)
  for (let press = 0; press < stage; press += 1) {
    const next = host.querySelector<HTMLButtonElement>('button[title="Next step"]:not(:disabled)')
    if (!next) break
    flushSync(() => next.click())
    await frames(1)
  }
  await frames(2)
  const box = host.getBoundingClientRect()
  return {
    text: describe(host, stage),
    rect: {
      x: Math.floor(box.left),
      y: Math.floor(box.top),
      width: Math.ceil(box.width),
      height: Math.ceil(box.height)
    }
  }
}
