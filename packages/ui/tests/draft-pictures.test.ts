import { describe, expect, it, vi } from 'vitest'
import { createDraftPictures } from '../src/lib/draft-pictures'

const picture = (name: string): File => new File(['x'], name, { type: 'image/png' })

describe('pictures on their way to the question being written (T147)', () => {
  it('go straight to the field that is open', () => {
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
    pictures.receive(take).leave()
    expect(take).toHaveBeenCalledExactlyOnceWith(files)
    const next = vi.fn()
    pictures.receive(next)
    expect(next).not.toHaveBeenCalled()
  })

  it('go to the field written in last, and to the one before it once that is closed', () => {
    const pictures = createDraftPictures()
    const [composer, expansion] = [vi.fn(), vi.fn()]
    const composing = pictures.receive(composer)
    const expanding = pictures.receive(expansion)
    pictures.give([picture('a.png')])
    expect(expansion).toHaveBeenCalledTimes(1)
    composing.first()
    pictures.give([picture('b.png')])
    expect(composer).toHaveBeenCalledTimes(1)
    expanding.first()
    expanding.leave()
    pictures.give([picture('c.png')])
    expect(composer).toHaveBeenCalledTimes(2)
    expect(expansion).toHaveBeenCalledTimes(1)
  })

  it('pass over a field put back by itself until it is written in', () => {
    const pictures = createDraftPictures()
    const [composer, resumed] = [vi.fn(), vi.fn()]
    pictures.receive(composer)
    const field = pictures.receive(resumed, true)
    pictures.give([picture('a.png')])
    expect(composer).toHaveBeenCalledTimes(1)
    field.first()
    pictures.give([picture('b.png')])
    expect(resumed).toHaveBeenCalledTimes(1)
  })
})
