import { describe, expect, it, vi } from 'vitest'

/*
 * The render window as a stand-in: it holds one drawing at a time, answers each job after a
 * delay of the job's own, and its picture is whatever it holds when captured.
 */
const fake = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload?: unknown) => void>()
  const state = { drawing: '', delays: new Map<string, number>() }
  return { handlers, state }
})

vi.mock('electron', () => {
  class BrowserWindow {
    webContents = {
      send: (_channel: string, job: { id: number; markdown: string }): void => {
        fake.state.drawing = job.markdown
        setTimeout(
          () =>
            fake.handlers.get('materials-render-result')?.(
              { sender: this.webContents },
              {
                id: job.id,
                ok: true,
                pageCount: 1,
                pages: [{ page: 1, text: job.markdown }],
                rect: { x: 0, y: 0, width: 10, height: 10 }
              }
            ),
          fake.state.delays.get(job.markdown) ?? 0
        )
      },
      capturePage: async () => {
        const drawing = fake.state.drawing
        return { isEmpty: () => false, toPNG: () => Buffer.from(drawing) }
      },
      on: (): void => undefined
    }
    isDestroyed = (): boolean => false
    getContentSize = (): number[] => [640, 2000]
    setContentSize = (): void => undefined
    on = (): void => undefined
    destroy = (): void => undefined
    loadFile = (): Promise<void> => {
      setTimeout(() => fake.handlers.get('materials-render-ready')?.({ sender: this.webContents }))
      return Promise.resolve()
    }
    loadURL = this.loadFile
  }
  return {
    BrowserWindow,
    ipcMain: {
      on: (channel: string, handler: (event: unknown, payload?: unknown) => void) =>
        fake.handlers.set(channel, handler)
    }
  }
})
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../../src/main/window-guards', () => ({ guardWindowNavigation: vi.fn() }))

import { renderVisual } from '../../src/main/materials/render'

describe('renderVisual', () => {
  it('pictures each visual it was asked for when two are drawn at once', async () => {
    // The first takes longer to draw, so without turns the second would be in the window when
    // the first is captured.
    fake.state.delays.set('first', 30)
    fake.state.delays.set('second', 1)
    const [first, second] = await Promise.all([renderVisual('first', 0), renderVisual('second', 0)])
    expect(Buffer.from(first.image ?? '', 'base64').toString()).toBe('first')
    expect(Buffer.from(second.image ?? '', 'base64').toString()).toBe('second')
    expect([first.text, second.text]).toEqual(['first', 'second'])
  })
})
