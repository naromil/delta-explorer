import { describe, expect, it } from 'vitest'
import {
  carriesFiles,
  dropEffectFor,
  dropFailureNotice,
  pastedFiles,
  splitPictures
} from '../src/lib/materials-drop'

describe('materials drop (T73, T77)', () => {
  it('takes only drags that carry files', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['text/plain', 'text/html'])).toBe(false)
    expect(carriesFiles([])).toBe(false)
  })

  it('says nothing when all was kept, and why not otherwise', () => {
    expect(dropFailureNotice([], 2)).toBeNull()
    expect(dropFailureNotice(['That file or folder cannot be read.'], 0)).toBe(
      'That file or folder cannot be read.'
    )
    expect(dropFailureNotice(['That file or folder cannot be read.'], 2)).toBe(
      '1 of 3 could not be read: That file or folder cannot be read.'
    )
  })
})

describe('the answer to a drag of files (#179)', () => {
  it('links where the source offers it, and copies where it offers only copy', () => {
    expect(dropEffectFor('all')).toBe('link')
    expect(dropEffectFor('copyLink')).toBe('link')
    expect(dropEffectFor('copyMove')).toBe('copy')
    expect(dropEffectFor('copy')).toBe('copy')
  })

  it('never asks a move, which would tell the source to delete the file', () => {
    expect(dropEffectFor('move')).toBeNull()
    expect(dropEffectFor('none')).toBeNull()
  })
})

describe('what a paste carries (T117)', () => {
  const paste = (names: string[], text = ''): string[] =>
    pastedFiles({
      clipboardData: {
        files: names.map((name) => ({ name })),
        getData: () => text
      } as unknown as DataTransfer
    }).map((file) => file.name)

  it('takes files copied in a file manager, whose text only names them', () => {
    expect(paste(['ch3.pdf', 'notes.md'], '/home/me/ch3.pdf\n/home/me/notes.md')).toEqual([
      'ch3.pdf',
      'notes.md'
    ])
    expect(paste(['ch3.pdf'], '/home/me/ch3.pdf')).toEqual(['ch3.pdf'])
    expect(paste(['image.png'], '/home/me/image.png')).toEqual(['image.png'])
  })

  it('takes a picture copied alone', () => {
    expect(paste(['image.png'])).toEqual(['image.png'])
  })

  it('takes the text of cells or paragraphs copied with a picture of them', () => {
    expect(paste(['image.png'], 'Year\tSales\n2025\t12')).toEqual([])
  })

  it('takes nothing from a paste of text', () => {
    expect(paste([], 'plain text')).toEqual([])
    expect(pastedFiles({ clipboardData: null })).toEqual([])
  })
})

describe('pictures among dropped files (T147)', () => {
  it('are told from the files the conversation keeps', () => {
    const shot = new File(['x'], 'image.png', { type: 'image/png' })
    const pdf = new File(['x'], 'ch3.pdf', { type: 'application/pdf' })
    const folder = new File([], 'notes')
    expect(splitPictures([pdf, shot, folder])).toEqual({ pictures: [shot], others: [pdf, folder] })
  })
})
