import { describe, expect, it, vi } from 'vitest'
import { createDraftPictures } from '../src/canvas/draft-pictures'

const picture = (name: string): File => new File(['x'], name, { type: 'image/png' })

describe('pictures on their way to the composer (T147)', () => {
  it('go straight to the composer that is open', () => {
    const pictures = createDraftPictures()
    const take = vi.fn()
    pictures.receive(take)
    const files = [picture('a.png')]
    expect(pictures.give(files)).toBe(true)
    expect(take).toHaveBeenCalledExactlyOnceWith(files)
  })

  it('wait for the composer being opened, and reach it once', () => {
    const pictures = createDraftPictures()
    const files = [picture('a.png')]
    expect(pictures.give(files)).toBe(false)
    const take = vi.fn()
    pictures.receive(take)
    expect(take).toHaveBeenCalledExactlyOnceWith(files)
    pictures.receive(null)
    const next = vi.fn()
    pictures.receive(next)
    expect(next).not.toHaveBeenCalled()
  })
})
